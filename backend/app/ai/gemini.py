"""Direct Gemini Developer API with optional, explicitly configured Groq backup.

Only inference is sent to providers. Shop reads, calculations, validation and
confirmed writes stay in SellerPilot. No CLI, filesystem tools or API-key URL.
"""
import asyncio
import base64
import binascii
import json
import logging
import re
from contextvars import ContextVar
from contextlib import asynccontextmanager
from datetime import date
from time import monotonic, perf_counter

import httpx
from app.core.security_headers import is_safe_external_url
from pydantic import SecretStr, ValidationError

from app.ai.advisor_contracts import AdviceExtraction, AdvicePreparation, DailyTools
from app.ai.client import (
    ADVISOR_SYSTEM_PROMPT, CLASSIFIER_SYSTEM_PROMPT, LISTING_SYSTEM_PROMPT, TRANSLATE_SYSTEM_PROMPT, response_prompt,
    translation_payload,
)
from app.ai.context import bounded_history
from app.ai.contracts import AIProviderError, ClassificationResult, ModelCommand, ParsedCommand, ProviderHealth, Translation
from app.ai.listing_contracts import ListingCopy, listing_validation_context
from app.ai.key_pool import GeminiKeyPool, rejected_gemini_key, retry_delay
from app.ai.money import money_hints, plain
from app.ai.text import assistant_text, reply_format_issue
from app.ai.edit_contracts import ProductEditCopy
from pathlib import Path

logger = logging.getLogger(__name__)
MODEL = 'gemini-3.5-flash-lite'
GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/'
GROQ_URL = 'https://api.groq.com/openai/v1/'
MAX_RESPONSE_BYTES = 1024 * 1024
MAX_REQUEST_BYTES = 18 * 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024
# Retry only incomplete/empty transport output, never blocked content or tools.
REPAIRABLE_OUTPUT_STAGES = {'api_output_limit', 'api_content', 'api_envelope'}
EDIT_SYSTEM_PROMPT=Path(__file__).with_name('prompts').joinpath('edit.md').read_text(encoding='utf-8')


def image_parts(images):
    if len(images) > 6:
        raise AIProviderError('invalid_response', stage='image_count')
    parts = []
    for image in images:
        mime, url = image.get('mime'), image.get('url')
        if mime not in ('image/jpeg', 'image/png', 'image/webp') or not isinstance(url, str) or not url.startswith(f'data:{mime};base64,'):
            raise AIProviderError('invalid_response', stage='image_format')
        encoded = url.split(',', 1)[1]
        if len(encoded) > ((MAX_IMAGE_BYTES + 2) // 3) * 4:
            raise AIProviderError('invalid_response', stage='image_size')
        try:
            content = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as error:
            raise AIProviderError('invalid_response', stage='image_encoding') from error
        valid = (content.startswith(b'\x89PNG\r\n\x1a\n') if mime == 'image/png' else
                 content.startswith(b'\xff\xd8\xff') if mime == 'image/jpeg' else
                 content.startswith(b'RIFF') and content[8:12] == b'WEBP')
        if not valid or not content or len(content) > MAX_IMAGE_BYTES:
            raise AIProviderError('invalid_response', stage='image_content')
        parts.append({'inlineData': {'mimeType': mime, 'data': encoded}})
    return parts


def key_value(key):
    return (key.get_secret_value() if isinstance(key, SecretStr) else key or '').strip()


def groq_strict_schema(schema):
    """Require every declared field, keeping nullable values and validation rules.

    Groq strict decoding requires closed objects and all properties in required.
    Work on a copy so Gemini and local Pydantic contracts remain unchanged.
    """
    def visit(value):
        if isinstance(value, list):
            return [visit(item) for item in value]
        if not isinstance(value, dict):
            return value
        result = {key: visit(item) for key, item in value.items() if key != 'default'}
        if result.get('type') == 'object' and 'properties' in result:
            result['required'] = list(result['properties'])
            result['additionalProperties'] = False
        return result
    return visit(schema)


async def post_json(http, url, headers, body, timeout):
    if not is_safe_external_url(url, ai_endpoint=True):
        raise AIProviderError('provider_rejected', stage='provider_origin')
    if len(json.dumps(body, ensure_ascii=False).encode()) > MAX_REQUEST_BYTES:
        raise AIProviderError('invalid_response', stage='request_size')
    try:
        # A float here overrides the client's short connect timeout as well as
        # its read timeout. Keep connection/pool waits short without truncating
        # a valid generation. The caller still owns the overall deadline.
        phase_timeout = httpx.Timeout(timeout, connect=min(5, timeout),
                                      write=min(10, timeout), pool=min(5, timeout))
        response = await http.post(url, headers=headers, json=body, timeout=phase_timeout, follow_redirects=False)
    except httpx.TimeoutException as error:
        phase = ('connect' if isinstance(error, httpx.ConnectTimeout) else
                 'read' if isinstance(error, httpx.ReadTimeout) else
                 'write' if isinstance(error, httpx.WriteTimeout) else
                 'pool' if isinstance(error, httpx.PoolTimeout) else 'network')
        raise AIProviderError('provider_timeout', stage=f'api_{phase}_timeout', retryable=True) from error
    except httpx.HTTPError as error:
        raise AIProviderError('provider_unavailable', stage='api_network', retryable=True) from error
    code = response.status_code
    if code != 200:
        reason = ('provider_rate_limited' if code == 429 else 'model_unavailable' if code == 404 else
                  'provider_rejected' if code in (400, 401, 403) else 'provider_unavailable')
        error = AIProviderError(reason, stage='api_http', retryable=code == 429 or code >= 500)
        error.http_status = code
        if code == 429:
            error.retry_after_seconds = retry_delay(response.headers.get('retry-after'))
        elif code == 400 and url.startswith(GEMINI_URL):
            error.rejected_key = invalid_key_response(response)
        raise error
    try:
        if len(response.content) > MAX_RESPONSE_BYTES:
            raise ValueError('response size')
        result = response.json()
        if not isinstance(result, dict):
            raise ValueError('response shape')
        return result
    except (ValueError, TypeError) as error:
        raise AIProviderError('invalid_response', stage='api_envelope') from error


def invalid_key_response(response):
    if response.status_code != 400 or len(response.content) > 32_768:
        return False
    try:
        envelope = response.json()
    except (ValueError, TypeError):
        return False
    return isinstance(envelope, dict) and rejected_gemini_key(envelope.get('error'))


class GroqBackup:
    """One backup attempt; never truncate the gallery to fit a model."""
    provider = 'groq'

    def __init__(self, http, api_key, model='qwen/qwen3.8-27b', *, max_tokens=2048):
        if model not in {'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'}:
            raise ValueError('Unsupported Groq backup model')
        self.http, self._key, self.model = http, key_value(api_key), model
        self.max_tokens, self._cooldown_until = max_tokens, 0.0

    def supports(self, count):
        return bool(self._key) and (count <= 3 if self.model == 'qwen/qwen3.8-27b' else count == 0)

    @property
    def available(self):
        return bool(self._key) and monotonic() >= self._cooldown_until

    async def generate(self, system, payload, images, schema, *, timeout, max_tokens=None):
        if not self.supports(len(images)):
            raise AIProviderError('model_unavailable', stage='backup_image_limit')
        if monotonic() < self._cooldown_until:
            raise AIProviderError('provider_rate_limited', stage='backup_cooldown')
        content = [{'type': 'text', 'text': json.dumps(payload, ensure_ascii=False, default=str)}]
        for part in images:
            data = part['inlineData']
            content.append({'type': 'image_url', 'image_url': {'url': f"data:{data['mimeType']};base64,{data['data']}"}})
        body = {'model': self.model, 'messages': [{'role': 'system', 'content': system},
                {'role': 'user', 'content': content}], 'stream': False,
                'max_completion_tokens': max_tokens or self.max_tokens,
                'reasoning_effort': 'none' if self.model.startswith('qwen/') and not schema else 'low'}
        if self.model.startswith('qwen/'):
            body['reasoning_format'] = 'hidden'
        if schema:
            # Structured work needs more care than a short chat. Strict decoding
            # prevents omitted fields; backend evidence checks still apply.
            body['response_format'] = {'type': 'json_schema', 'json_schema': {
                'name': 'sellerpilot', 'strict': True, 'schema': groq_strict_schema(schema)}}
        try:
            result = await post_json(self.http, GROQ_URL + 'chat/completions',
                {'Authorization': 'Bearer ' + self._key}, body, timeout)
            choices = result['choices']
            if not isinstance(choices, list) or len(choices) != 1 or choices[0].get('finish_reason') != 'stop':
                raise ValueError('unfinished backup response')
            message = choices[0]['message']
            if message.get('tool_calls') or message.get('function_call'):
                raise AIProviderError('tool_not_allowed', stage='backup_tools')
            text = message['content']
            if not isinstance(text, str) or not text.strip() or len(text) > 16000:
                raise ValueError('backup content')
            return text.strip()
        except AIProviderError as error:
            if error.reason == 'provider_rate_limited':
                self._cooldown_until = monotonic() + getattr(error, 'retry_after_seconds', 60)
            raise
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            raise AIProviderError('invalid_response', stage='backup_response') from error


class GeminiClient:
    provider = 'gemini'
    natural_responses = True
    prefer_model_intent = True
    prefer_direct_facts = True
    prefer_direct_pricing = True

    def __init__(self, http, api_key, model=MODEL, *, timeout=60, max_tokens=2048, advice_max_tokens=4096, backup=None, credentials=None, project='', rpm=None):
        if model not in {MODEL, 'gemini-3.8-flash'}:
            raise ValueError('Unsupported Gemini model')
        self.http, self.model = http, model
        self.keys = GeminiKeyPool(credentials if credentials is not None else [(api_key, project)],
                                 rpm=rpm or (15 if model == MODEL else 5))
        self.timeout, self.max_tokens, self.backup = timeout, max_tokens, backup
        self.advice_max_tokens = advice_max_tokens
        self._health = ProviderHealth(availability='unavailable')
        self._health_until = 0.0
        self._response_source = ContextVar('gemini_response_source', default=(self.provider, self.model))
        self._deadline = ContextVar('gemini_turn_deadline', default=None)

    @asynccontextmanager
    async def generation_scope(self):
        """One deadline across intent, extraction, correction and final wording."""
        token = self._deadline.set(perf_counter() + self.timeout) if self._deadline.get() is None else None
        try:
            yield
        finally:
            if token is not None:
                self._deadline.reset(token)

    def remaining_seconds(self):
        deadline = self._deadline.get()
        return self.timeout if deadline is None else max(0, deadline - perf_counter())

    @property
    def response_provider(self):
        return self._response_source.get()[0]

    @property
    def response_model(self):
        return self._response_source.get()[1]

    async def check_health(self):
        if self.keys.available() is None:
            return ProviderHealth(availability='unavailable')
        if monotonic() < self._health_until:
            return self._health
        try:
            checked = set()
            self._health = ProviderHealth(availability='unavailable')
            while credential := self.keys.available(excluded=checked):
                checked.add(credential.slot)
                response = await self.http.get(GEMINI_URL + self.model,
                    headers={'x-goog-api-key': credential.secret}, timeout=5, follow_redirects=False)
                if response.status_code in (401, 403) or invalid_key_response(response):
                    self.keys.disable(credential)
                    continue
                data = response.json() if response.status_code == 200 else {}
                ready = (data.get('name') == 'models/' + self.model
                         and 'generateContent' in data.get('supportedGenerationMethods', []))
                self._health = ProviderHealth(availability='available' if ready else 'unavailable', model_available=ready)
                break
        except (httpx.HTTPError, ValueError, TypeError, AttributeError):
            self._health = ProviderHealth(availability='unavailable')
        self._health_until = monotonic() + 30
        return self._health

    async def classify(self, message: str, *, today: date):
        command = await self._structured(CLASSIFIER_SYSTEM_PROMPT, {
            'today': today.isoformat(), 'current_message': message, 'money_interpretations': money_hints(message)}, ModelCommand)
        try:
            parsed = ParsedCommand.model_validate(command.model_dump())
        except ValidationError as error:
            raise AIProviderError('invalid_response', stage='command_parameters') from error
        return ClassificationResult(command=parsed, provider=self.response_provider, model=self.response_model)

    async def respond(self, message, *, history, facts):
        payload = {'current_message': message, 'history': bounded_history(history),
                   'shop_facts': facts, 'money_interpretations': money_hints(message)}
        try:
            async with self.generation_scope(), asyncio.timeout(self.remaining_seconds()):
                for attempt in range(2):
                    try:
                        text = assistant_text(await self._generate(response_prompt(facts), payload))
                        if reply_format_issue(text):
                            raise AIProviderError('invalid_response', stage='api_content')
                        return text
                    except AIProviderError as error:
                        if attempt or error.stage not in REPAIRABLE_OUTPUT_STAGES:
                            raise
                        payload['response_correction'] = 'Return a complete, non-empty Vietnamese answer as plain text. Keep it concise and grounded in shop_facts.'
        except TimeoutError as error:
            raise AIProviderError('provider_timeout', stage='api_deadline') from error

    async def compose_listing(self, *, facts, history, images):
        result = await self._structured(LISTING_SYSTEM_PROMPT, {
            'known_product': facts, 'history': bounded_history(history, turns=12),
            'images_attached': bool(images), 'image_count': len(images)}, ListingCopy,
            images=images, context=listing_validation_context(facts, history))
        return result.model_dump_json()

    async def analyze_advice(self, message, *, history, context):
        result = await self._structured(ADVISOR_SYSTEM_PROMPT, {
            'current_message': message, 'history': bounded_history(history, turns=16),
            'memory': context, 'money_interpretations': money_hints(message)}, AdviceExtraction)
        return result.model_dump_json()

    async def compose_product_edit(self,message,*,history,product):
        text=plain(message)
        rewrite=bool(re.search(r'toi uu|viet lai|soan lai|tu viet|hay hon',text))
        fields=[field for field,pattern in (('name',r'tieu de|ten san pham|doi ten|sua ten'),('description',r'mo ta'))
                if rewrite and re.search(pattern,text)]
        return await self._structured(EDIT_SYSTEM_PROMPT,{
            'current_message':message,'history':bounded_history(history,turns=8),
            'current_product':product,'fields_to_rewrite':fields,'money_interpretations':money_hints(message)},ProductEditCopy,
            context={'rewrite_fields':fields})

    async def select_daily_tools(self, message, *, counts):
        return await self._structured(
            'Choose read-only tools in priority order for a seller briefing. orders previews pending orders, '
            'inventory checks stockouts, reviews checks unanswered feedback. Include all three unless the '
            'seller explicitly narrows the goal. Respect requested priorities. Never authorize a write.',
            {'goal': message, 'counts': counts}, DailyTools)

    async def prepare_advice(self, message, *, history, context, facts):
        system = (response_prompt(facts) + '\n\nQUY TẮC TRÍCH BỐI CẢNH:\n' + ADVISOR_SYSTEM_PROMPT
            + '\nTrả JSON theo schema: extraction là phần đọc hiểu; answer là văn bản trả lời tiếng Việt dựa '
            'trên shop_facts. Không lồng JSON vào answer. Nếu cần tính lợi nhuận, lưu thông tin mới hoặc tra '
            'sản phẩm cụ thể, để answer=null để backend kiểm tra trước. Không nói đã lưu hay đã thay đổi shop.')
        return await self._structured(system, {'current_message': message,
            'history': bounded_history(history, turns=16), 'memory': context,
            'shop_facts': facts, 'money_interpretations': money_hints(message)}, AdvicePreparation)

    async def translate(self, text, *, target, previous=None, correction=None):
        # The caller bounds this step, so a slow answer still gets its translation.
        token = self._deadline.set(None)
        try:
            return (await self._structured(TRANSLATE_SYSTEM_PROMPT,
                translation_payload(text, target, previous, correction), Translation)).text
        finally:
            self._deadline.reset(token)

    async def _structured(self, system, payload, schema, *, images=None, context=None):
        payload = dict(payload)
        try:
            async with self.generation_scope(), asyncio.timeout(self.remaining_seconds()):
                for attempt in range(2):
                    try:
                        text = await self._generate(system, payload, images=images, schema=schema.model_json_schema())
                        fenced = re.fullmatch(r'```(?:json)?\s*([\s\S]*?)\s*```', text.strip(), re.I)
                        return schema.model_validate_json(fenced.group(1) if fenced else text, context=context)
                    except AIProviderError as error:
                        if error.stage not in REPAIRABLE_OUTPUT_STAGES:
                            raise
                        payload['format_correction'] = [{'field':'<object>', 'type':'output_limit' if error.stage == 'api_output_limit' else 'incomplete_output',
                            'rule':'Return one complete compact JSON object. Keep generated copy concise. Do not change seller-provided facts.'}]
                        if attempt:
                            return await self._structured_backup(system, payload, schema, images, context, error)
                    except ValidationError as error:
                        fields = sorted({str(item['loc'][0]) if item['loc'] and item['loc'][0] in schema.model_fields else '<object>'
                                         for item in error.errors()})
                        logger.warning('AI structured response rejected: schema=%s attempt=%s fields=%s types=%s',
                                       schema.__name__, attempt + 1, ','.join(fields),
                                       ','.join(sorted({item['type'] for item in error.errors()})))
                        payload['format_correction'] = [{'field': '.'.join(map(str, item['loc'])),
                            'type': item['type'], 'rule': item['msg']} for item in error.errors()[:8]]
                        if attempt:
                            return await self._structured_backup(system, payload, schema, images, context,
                                AIProviderError('invalid_response', stage='structured_output'))
        except TimeoutError as error:
            raise AIProviderError('provider_timeout', stage='structured_deadline') from error

    async def _structured_backup(self, system, payload, schema, images, context, original_error):
        """One configured repair, with the same evidence checks and turn deadline."""
        parts = image_parts(images or [])
        if (self.response_provider != self.provider or not self.backup or not self.backup.available
                or not self.backup.supports(len(parts)) or self.remaining_seconds() <= 0):
            raise original_error
        remaining = min(20, self.remaining_seconds())
        logger.warning('AI structured repair using configured backup: schema=%s provider=%s images=%s',
                       schema.__name__, self.backup.provider, len(parts))
        async with asyncio.timeout(remaining):
            text = await self.backup.generate(system, payload, parts, schema.model_json_schema(),
                timeout=remaining, max_tokens=self.advice_max_tokens if 'target_language' in payload
                or payload.get('shop_facts', {}).get('business_advisory') else self.max_tokens)
        self._response_source.set((self.backup.provider, self.backup.model))
        try:
            return schema.model_validate_json(text, context=context)
        except ValidationError as error:
            raise AIProviderError('invalid_response', stage='structured_backup') from error

    async def _generate(self, system, payload, *, images=None, schema=None):
        started = perf_counter()
        task = ('translate' if 'target_language' in payload else 'listing' if 'known_product' in payload else 'classify' if 'today' in payload else
                'prepare_advice' if 'memory' in payload and 'shop_facts' in payload else
                'extract_advice' if 'memory' in payload else 'product_edit' if 'current_product' in payload else 'chat')
        actual_provider, actual_model, outcome = None, None, 'error'
        failure_reason = failure_stage = None
        parts = image_parts(images or [])
        advice = bool(payload.get('shop_facts', {}).get('business_advisory'))
        output_tokens = self.advice_max_tokens if advice or 'target_language' in payload else self.max_tokens
        can_backup = self.backup is not None and self.backup.available and self.backup.supports(len(parts))
        try:
            if not self.keys.configured:
                raise AIProviderError('provider_unavailable', stage='api_key_missing')
            self._response_source.set((self.provider, self.model))
            try:
                config = {'maxOutputTokens': output_tokens,
                    'thinkingConfig': {'includeThoughts': False,
                        'thinkingLevel': 'MINIMAL' if self.model == MODEL else 'LOW'}}
                if schema:
                    config['responseFormat'] = {'text': {'mimeType': 'APPLICATION_JSON', 'schema': schema}}
                body = {'systemInstruction': {'parts': [{'text': system}]},
                    'contents': [{'role': 'user', 'parts': [{'text': json.dumps(payload, ensure_ascii=False, default=str)}, *parts]}],
                    'generationConfig': config}
                data = await self._gemini_request(body, can_backup=can_backup, started=started)
                if data.get('promptFeedback', {}).get('blockReason'):
                    raise AIProviderError('provider_rejected', stage='api_content_blocked')
                candidates = data.get('candidates')
                if isinstance(candidates, list) and len(candidates) == 1 and candidates[0].get('finishReason') == 'MAX_TOKENS':
                    raise AIProviderError('invalid_response', stage='api_output_limit')
                if not isinstance(candidates, list) or len(candidates) != 1 or candidates[0].get('finishReason') != 'STOP':
                    raise AIProviderError('invalid_response', stage='api_unfinished')
                output = candidates[0]['content']['parts']
                if any('functionCall' in part or 'executableCode' in part for part in output):
                    raise AIProviderError('tool_not_allowed', stage='api_tools')
                text = ''.join(part.get('text', '') for part in output if part.get('thought') is not True)
                if not text.strip() or len(text) > 16000:
                    raise AIProviderError('invalid_response', stage='api_content')
                self._response_source.set((self.provider, self.model))
                actual_provider, actual_model, outcome = self.provider, self.model, 'ok'
                self._health = ProviderHealth(availability='available', model_available=True)
                self._health_until = monotonic() + 30
                return text.strip()
            except AIProviderError as error:
                self._health = ProviderHealth(availability='unavailable')
                self._health_until = monotonic() + 30
                if not error.retryable or not can_backup:
                    raise
                logger.warning('Gemini using configured Groq backup: task=%s reason=%s stage=%s http_status=%s elapsed_ms=%s model=%s images=%s',
                               task, error.reason, error.stage, getattr(error, 'http_status', None),
                               round((perf_counter() - started) * 1000), self.backup.model, len(parts))
                remaining = min(self.remaining_seconds(), self.timeout - (perf_counter() - started))
                if remaining <= 0:
                    raise
                try:
                    actual_provider, actual_model = self.backup.provider, self.backup.model
                    async with asyncio.timeout(min(20, remaining)):
                        text = await self.backup.generate(system, payload, parts, schema, timeout=min(20, remaining),
                                                          max_tokens=output_tokens)
                except TimeoutError as deadline:
                    raise AIProviderError('provider_timeout', stage='backup_deadline', retryable=True) from deadline
                self._response_source.set((self.backup.provider, self.backup.model))
                actual_provider, actual_model, outcome = self.backup.provider, self.backup.model, 'ok'
                return text
        except asyncio.CancelledError:
            outcome = 'cancelled'
            raise
        except AIProviderError as error:
            failure_reason, failure_stage = error.reason, error.stage
            raise
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            failure_reason, failure_stage = 'invalid_response', 'api_protocol'
            raise AIProviderError('invalid_response', stage='api_protocol') from error
        finally:
            logger.info('AI generation timing: task=%s provider=%s model=%s status=%s total_ms=%s images=%s remaining_ms=%s reason=%s stage=%s',
                        task, actual_provider or self.provider, actual_model or self.model, outcome,
                        round((perf_counter() - started) * 1000), len(parts), round(self.remaining_seconds() * 1000), failure_reason, failure_stage)

    async def _gemini_request(self, body, *, can_backup, started):
        tried = set()
        last_error = None
        while True:
            remaining = min(self.remaining_seconds(), self.timeout - (perf_counter() - started))
            if remaining <= 0:
                raise AIProviderError('provider_timeout', stage='api_deadline', retryable=True)
            credential = self.keys.available(excluded=tried, reserve=True)
            if credential is None:
                break
            tried.add(credential.slot)
            try:
                # Extra Gemini credentials are for quota/auth failover. A slow but valid
                # image request cannot safely be replayed with another key, so keep the
                # full request deadline instead of shortening every multi-key call to 15s.
                # Reserve up to 20s for an available backup. A fixed 15s cutoff
                # was rejecting valid Gemini replies (measured >16s on live API),
                # leaving part of the configured deadline unused. For short
                # deadlines share the time; never extend the overall deadline.
                timeout = max(remaining / 2, remaining - 20) if can_backup else remaining
                try:
                    # httpx phase timeouts alone are not a wall-clock budget:
                    # connect + upload + read can otherwise consume backup time.
                    async with asyncio.timeout(timeout):
                        return await post_json(self.http, GEMINI_URL + self.model + ':generateContent',
                            {'x-goog-api-key': credential.secret}, body, timeout)
                except TimeoutError as deadline:
                    raise AIProviderError('provider_timeout', stage='api_primary_deadline', retryable=True) from deadline
            except AIProviderError as error:
                if error.reason == 'provider_rate_limited':
                    self.keys.rate_limited(credential, getattr(error, 'retry_after_seconds', 60))
                elif error.reason == 'provider_rejected' and error.stage == 'api_http':
                    # Only authentication/authorization errors are key-specific.
                    # A malformed request must not spend requests on every key.
                    if getattr(error, 'http_status', None) not in (401, 403) and not getattr(error, 'rejected_key', False):
                        raise
                    self.keys.disable(credential)
                else:
                    raise
                last_error = error
                logger.warning('Gemini key unavailable: slot=%s reason=%s', credential.slot, error.reason)
        if last_error:
            raise last_error
        if all(credential.disabled for credential in self.keys.credentials):
            raise AIProviderError('provider_rejected', stage='api_keys_rejected')
        raise AIProviderError('provider_rate_limited', stage='api_cooldown', retryable=True)
