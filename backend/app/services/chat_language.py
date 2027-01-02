"""Chat in the seller's language while the shop logic keeps working in Vietnamese.

Intent rules, evidence checks and the stored conversation all read Vietnamese.
A message in another language is translated before that work and its answer is
translated afterwards. A translation that loses or changes a figure is dropped.
"""
import asyncio
import json
import logging
import re
from collections import OrderedDict
from datetime import datetime
from decimal import Decimal, InvalidOperation

from app.ai.chinese import CHINESE, HAN, compact, typed_language, written
from app.ai.contracts import AIProviderError
from app.ai.quick_reads import foreign_sales_text, read_text
from app.models.agent_run import AgentRun
from app.services.ai.guardrails import detect_prompt_injection, refusal
from app.services.conversations import foreign_price_change, name_to_sku, recent_runs
from app.services.daily_plan import is_daily_request, plan_answer
from app.services.fixed_answers import fixed_answer
from app.services.live_language import spoken_language
from app.services.live_shop import chinese_sales_answer, english_sales_answer
from app.services.stock_language import stock_answer

logger = logging.getLogger(__name__)

TARGETS = {'vi': 'Vietnamese', 'en': 'English', 'zh': 'Simplified Chinese',
           'hk': 'Traditional Chinese as written in Hong Kong, also clear to readers in Taiwan'}
TRANSLATION_SECONDS = 20
PLAN_SECONDS = 9
TODAY = 'Hôm nay shop có bao nhiêu đơn và giá trị đơn hàng bao nhiêu?'
LOW_STOCK, STOCK, PRODUCTS = 'Những sản phẩm nào sắp hết hàng?', 'Kiểm tra tồn kho', 'Shop đang có những sản phẩm nào?'
# Everyday questions are understood without an AI call, also when no provider is reachable.
_QUESTIONS = (
    (TODAY, r'how many orders did (?:the shop|we|i) get today,? and what is the order value', r'今天店(?:铺|里)?有多少订单订单金额是多少'),
    (LOW_STOCK, r'(?:which|what) (?:products|items|skus) are (?:running low|low (?:on|in) stock|almost out of stock)'
                r'|(?:check|show me)? ?low stock',
                r'有?(?:哪些|什么)(?:商品|产品|货)(?:快|要|快要)(?:没货|卖完|售罄)了?|(?:查看)?库存不足(?:的商品)?'),
    (STOCK, r'(?:how is|show me|check) (?:the |our )?(?:stock|inventory)', r'(?:查看)?库存(?:情况)?(?:怎么样|如何)?'),
    (PRODUCTS, r'(?:what|which) products (?:does the shop|do we|do i) have', r'店(?:铺|里)(?:现在)?有(?:哪些|什么)(?:商品|产品)'),
)

_AMOUNT = re.compile(r'(?<![\w.,])(\d+(?:[.,]\d+)*)(?:\s?(tỷ|tỉ|triệu|tr|nghìn|ngàn|k|billion|million|thousand|百万|百萬|千万|千萬|亿|億|万|萬|千)(?![a-zà-ỹ]))?', re.I)
_UNITS = {'tỷ': 9, 'tỉ': 9, 'billion': 9, 'triệu': 6, 'tr': 6, 'million': 6, '百万': 6, '百萬': 6, '千万': 7, '千萬': 7,
          'nghìn': 3, 'ngàn': 3, 'k': 3, 'thousand': 3, '千': 3, '万': 4, '萬': 4, '亿': 8, '億': 8}
_CODE = re.compile(r'\b(?:[A-Z0-9]+(?:[-_][A-Z0-9]+)+|[A-Z]+\d[A-Z0-9]*)\b')


def amounts(text):
    values = set()
    for number, unit in _AMOUNT.findall(text):
        grouped = re.fullmatch(r'\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*', number)
        try:
            value = Decimal(re.sub(r'[.,]', '', number) if grouped else number.replace(',', '.'))
        except InvalidOperation:  # Versions and other dotted numbers are compared as written.
            values.add(number)
            continue
        values.add((value * 10 ** _UNITS.get(unit.lower(), 0)).normalize())
    return values


def _written(value):
    return f'{value:f}' if isinstance(value, Decimal) else value


def lost_facts(source, translated):
    """Figures and codes that a translation dropped or made up."""
    before, after = amounts(source), amounts(translated)
    lost = [_written(value) for value in before - after]
    # "một đơn" may become "1 order"; larger new figures are invented.
    lost += [_written(value) for value in after - before if not isinstance(value, Decimal) or value > 31 or value % 1]
    return lost + [code for code in dict.fromkeys(_CODE.findall(source)) if code.lower() not in translated.lower()]


def localized_numbers(text):
    """1.500.000 and 11,1% as English and Chinese readers write them."""
    text = re.sub(r'(?<=\d)\s?đ(?!\w)', '₫', text)
    text = re.sub(r'(?<![\w.,/-])\d{4,}(?=\s?(?:₫|VND\b|dong\b|越南盾))', lambda match: f'{int(match[0]):,}', text)
    text = re.sub(r'(?<![\w.,/-])\d{1,3}(?:\.\d{3})+(?![\w/-]|[.,]\d)', lambda match: match[0].replace('.', ','), text)
    return re.sub(r'(?<![\w.,])(\d+),(\d{1,2})(?=\s?%)', r'\1.\2', text)


_translations = OrderedDict()


async def translate(provider, text, language, *, previous=None):
    """The translated text, or None when it is unavailable or not faithful."""
    key = (language, previous, text)
    if key in _translations:
        _translations.move_to_end(key)
        return _translations[key]
    call = getattr(provider, 'translate', None)
    if not callable(call):
        return None
    lost = None
    try:
        async with asyncio.timeout(TRANSLATION_SECONDS):
            for _ in range(2):
                result = (await call(text, target=TARGETS[language], previous=previous, correction=lost)).strip()
                lost = lost_facts(text, result)
                if result and not lost:
                    result = result if language == 'vi' else written(language, localized_numbers(result))
                    _translations[key] = result
                    if len(_translations) > 256:
                        _translations.popitem(last=False)
                    return result
        logger.warning('Dropped a translation that changed %s figures: target=%s', len(lost), language)
    except (AIProviderError, TimeoutError) as error:
        logger.warning('Translation unavailable: target=%s reason=%s', language, getattr(error, 'reason', 'timeout'))
    return None


async def plan_in_language(provider, answer, language):
    """A written plan for a Live seller. The voice waits for it, so a slow translation is given up."""
    if language == 'vi' or not answer:
        return answer
    try:
        return await asyncio.wait_for(translate(provider, answer, language), PLAN_SECONDS) or answer
    except TimeoutError:
        logger.warning('Live plan kept in Vietnamese: target=%s reason=timeout', language)
        return answer


def reply_language(payload):
    """The language the seller wrote in; the app's language when the text does not tell."""
    if not payload.language:
        return 'vi'
    text = payload.display_text or payload.message
    language = spoken_language(text, None, payload.language)
    # Typed characters show which script the seller reads.
    return typed_language(text, language) if language in CHINESE and HAN.search(text) else language


def known_question(message, language):
    chinese = language in CHINESE
    text = compact(message) if chinese else read_text(message).strip(' .?!')
    return next((vietnamese for vietnamese, english, han in _QUESTIONS
                 if re.fullmatch(han if chinese else english, text)), None)


async def shop_message(payload, language, provider, *, previous=None):
    """The Vietnamese request. Unknown wording is passed on as the seller wrote it."""
    message = payload.message
    text = read_text(message)
    if payload.display_text or foreign_sales_text(text) != text:
        return message  # Already Vietnamese, or read by the shared sales grammar.
    if detect_prompt_injection(message) or is_daily_request(message):
        return message  # Both are recognised in the seller's own language.
    if not re.search(r'[^\W\d_]{2}', _CODE.sub('', message)):
        return message  # Only a SKU, a price or a quantity.
    return known_question(message, language) or await translate(provider, message, 'vi', previous=previous) or message


async def shown_reply(data, language, provider, *, today):
    if data.provider == 'deterministic_parser':
        try:
            sales = data.facts if data.tool == 'get_shop_summary' else data.facts.get('sales')
            if sales:
                answer = (english_sales_answer if language == 'en' else chinese_sales_answer)(sales, today=today)
                # Live reads the same sentence aloud and says the currency in words.
                sold = written(language, re.sub(r'(?<=\d) ?(?:dong|越南盾)', '₫', answer))
                if data.tool == 'get_shop_summary':
                    return sold
                if stock := stock_answer(data.tool, data.facts, language):
                    return f'{sold}\n\n{stock}'
            if data.tool == 'prepare_daily_plan':
                return plan_answer(data.facts, language)
            if data.tool == 'refuse_instruction':
                return refusal(language)
            if answer := stock_answer(data.tool, data.facts, language):
                return answer
        except (KeyError, TypeError, ValueError):
            pass  # Partial facts still have the Vietnamese answer to translate.
    return fixed_answer(data.answer, language) or await translate(provider, data.answer, language)


async def answer_in_language(payload, session, shop, provider, dispatch):
    language = reply_language(payload)
    if language == 'vi':
        return await dispatch(payload)
    last = recent_runs(session, shop, str(payload.conversation_id), limit=1) if payload.conversation_id else []
    original = payload.display_text or payload.message
    request = foreign_price_change(shop, original) or await shop_message(payload, language, provider, previous=last[-1].answer[:600] if last else None)
    request = name_to_sku(shop, request, original, today=datetime.now(shop.timezone).date())
    result = await dispatch(payload.model_copy(update={'message': request}))
    data = result.data
    answer = await shown_reply(data, language, provider, today=datetime.now(shop.timezone).date())
    shown = {'language': language, 'shown_message': original,
             **({'shown_answer': answer} if answer else {})}
    data.facts = {**data.facts, **shown}
    if answer:
        data.answer = answer
    if run := session.get(AgentRun, data.run_id):
        run.facts_json = json.dumps({**json.loads(run.facts_json), **shown}, ensure_ascii=False)
    return result


async def browser_answer_in_language(payload, provider, assist):
    """The side panel's chat about a marketplace page. Listing drafts stay Vietnamese."""
    language = reply_language(payload)
    if language == 'vi' or payload.mode != 'chat':
        return await assist(payload, provider)
    previous = payload.history[-1].content[:600] if payload.history else None
    request = await shop_message(payload, language, provider, previous=previous)
    result = await assist(payload.model_copy(update={'message': request}), provider)
    return {**result, 'answer': await translate(provider, result['answer'], language) or result['answer']}
