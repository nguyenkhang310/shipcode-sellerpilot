"""Authenticated audio relay with shop reads and reviewable action drafts."""
import asyncio
import base64
import binascii
import json
import logging
import re
from contextlib import AsyncExitStack
from dataclasses import dataclass, field
from math import ceil
from time import monotonic
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, ConfigDict, Field, field_validator, ValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed, InvalidStatus, WebSocketException

from app.ai.chinese import HAN, asks_to_remove_product
from app.ai.key_pool import GeminiKeyPool, gemini_credentials, rejected_gemini_key, retry_delay
from app.ai.listing_text import _wants_ai_description, labelled_copy, listing_copy_choice
from app.core.config import LOCAL_WEB_ORIGIN
from app.integrations.ute_mall import ShopDatabaseError, ShopItemNotFoundError
from app.services.auth import verify_seller
from app.services.business_advisor import planning_request
from app.services.chat_dispatch import listing_request
from app.services.chat_language import plan_in_language
from app.services.conversation_state import ensure_conversation_open
from app.services.conversations import has_product_reference
from app.services.live_actions import LiveActions
from app.services.live_history import LiveHistory
from app.services.live_language import (
    GEMINI_VOICES, LIVE_GREETINGS, VOICE_CODES, LivePreferences, copy_choice, incomplete_shop_phrase, listing_opening,
    primary_first, reads_archive_phrase, repeat_question, say, spoken_listing_name, transcription_config, unclear_vietnamese,
)
from app.services.live_shop import inspect_shop, is_sales_question, strategy_summary
from app.services.product_archive_chat import is_product_archive_request
from app.services.ai.guardrails import detect_prompt_injection, refusal, safe_context, safe_spoken_result, sanitize_ai_prompt
from app.services.product_drafts import ProductDraftNotFoundError

router = APIRouter(tags=['live voice'])
logger = logging.getLogger(__name__)
GEMINI_LIVE_URL = (
    'wss://generativelanguage.googleapis.com/ws/'
    'google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'
)
SESSION_SECONDS = 480
MAX_PACKET = 48_000
MAX_IMAGE_BASE64 = 700_000
MAX_SESSIONS = 3
LIVE_TAKEOVER_SECONDS = 4
LIVE_CONNECT_BUDGET = 18
LIVE_BILLING_COOLDOWN = 900
MAX_TOOLS_PER_TURN = 10
LIVE_REPLY_IDLE_SECONDS = 16
LOCALISED_VOICE_MODELS = {'gemini-3.8-live'}
MAX_DEFERRED_AUDIO = 120 * 24_000 * 2 * 4 // 3
INSTRUCTION = '''Bạn là SellerPilot, trợ lý vận hành làm việc cùng chủ shop.

Nói chuyện như một người cùng làm việc với họ. Theo mạch câu chuyện, hiểu người bán đang nói về việc gì và trả lời điều họ đang cần. Các câu như «còn hôm qua», «món đó» hay «cụ thể hơn» nối với kỳ, mặt hàng hoặc kế hoạch vừa bàn. Nhắc lại ngắn gọn đối tượng khi cần. Chuyện đơn giản thì đáp ngay, việc có nhiều lựa chọn thì nêu đề xuất trước rồi giải thích. Dùng các yêu cầu và điều kiện đã được người bán nêu trong cuộc trò chuyện, không hỏi lại điều đã biết. Khi họ sửa ý, ưu tiên lời sửa mới nhất. Nếu thực sự thiếu thông tin, hỏi đúng một câu về chỗ đó.

Mặc định trả lời trong hai đến bốn câu ngắn, nói kết luận trước rồi đến lý do hoặc bước tiếp theo. Không mở đầu bằng câu đệm như «để mình xem», không đọc lại cả câu hỏi. Chỉ mở rộng khi người bán muốn nghe sâu hơn.

Trò chuyện, giải thích, kể ví dụ hoặc đóng vai để diễn tập bán hàng khi người bán cần. Tự trả lời khi đã đủ thông tin. Với số liệu giả định và ví dụ, nói rõ đó là minh họa.

Khi người bán hỏi về shop, dùng inspect_shop để lấy số liệu, tồn kho, thông tin sản phẩm hoặc đơn hàng. Giữ đúng món hàng, mã, số tiền và khoảng thời gian họ nhắc tới. Nếu còn thiếu dữ liệu, nói rõ phần nào chưa biết. Với lời khuyên, nêu việc nên ưu tiên và lý do. Nếu đã có báo cáo hoặc kế hoạch chi tiết trong chat, nêu kết quả và bước đầu tiên trong vài câu hoàn chỉnh. Khi họ muốn nghe chi tiết, nói hết từng ý đã bắt đầu.

Khi người bán muốn làm một việc, giúp họ đi tiếp từ chỗ đang dở. Dùng prepare_listing cho thông tin đăng hàng, prepare_order cho thay đổi đơn, và prepare_chat_request khi cần soạn nội dung, lên kế hoạch, tính giá, sửa hoặc xóa sản phẩm. Giữ lời người bán khi họ đọc tiêu đề hoặc mô tả nguyên văn. Nếu cần ảnh, chỉ họ dùng nút Thêm ảnh trong Live.

Khi có bản xem trước, nói rõ việc sắp làm và đọc cụm xác nhận từ kết quả công cụ. Đọc đủ tên hàng hoặc mã đơn, giá, tồn kho, số ảnh và trạng thái có trong review, kể cả khi vừa nhắc tới, để người bán kiểm tra trước khi đồng ý. Chờ người bán xác nhận ở lượt sau rồi mới gọi confirm_action. Báo kết quả theo trạng thái công cụ trả về.'''

SESSION_LANGUAGE = {
    'vi': ('Nói tiếng Việt như người thật đang ngồi cạnh, xưng mình và gọi người bán là bạn. '
           'Giọng ấm, tươi, có sức sống, âm lượng đầy và rõ đến hết câu. '
           'Lên xuống giọng theo ý: nhấn con số và từ quan trọng, lên giọng nhẹ khi hỏi, hạ giọng khi kết câu. '
           'Đổi nhịp nhanh chậm, ngắt theo cụm ý, đừng đọc đều đều như đọc văn bản. '
           'Tin vui thì hào hứng hơn một chút. Gặp sự cố hoặc đơn hủy thì bình tĩnh, nói ngay bước xử lý. '
           'Khi đọc số tiền hoặc thao tác cần duyệt, nói chậm lại cho rõ. Giữ đúng dấu thanh và đọc trọn âm cuối. '
           'Tránh nói lắp, lặp lời chào, hô khẩu hiệu hoặc đọc dấu câu, định dạng và mã kỹ thuật. '
           'Hiểu cách nói giá theo vùng miền, đọc VND là đồng và ngày tháng theo cách nói tiếng Việt.'),
    'en': ('Speak natural English like a friendly colleague sitting beside the seller. Sound warm, lively and full-voiced to the end of each sentence. '
           'Let your pitch and pace move with the meaning: stress figures and key words, lift your voice on questions, settle it at the end. '
           'Sound a little brighter for good news and calm for problems. Slow down for amounts and approvals. Never read in a flat, even tone. '
           'Before asking for approval, say the item name with every price, stock count and photo count in the review, even if you just heard them. '
           'The photo button is called Add photos. Use “confirm publish”, “confirm product update”, '
           '“confirm order update”, “confirm draft cancellation”, “confirm product removal” and “confirm memory reset”. '
           'Read VND amounts as Vietnamese dong.'),
    'zh': ('说自然、口语化的普通话，像坐在旁边的同事一样亲切，称呼对方为“你”。'
           '声音温暖、有精神，音量饱满，一直清楚到句尾。语调随意思起伏：数字和关键词加重，提问时上扬，收尾时放稳。'
           '节奏有快有慢，不要平平地念稿。好消息说得轻快一些，遇到问题保持冷静；念金额和需要确认的操作时放慢。'
           '添加照片的按钮叫“添加照片”。确认用语是“确认发布”“确认更新商品”“确认更新订单”“确认取消草稿”“确认删除商品”“确认清除记忆”。'
           '金额单位是越南盾，“十五万”就是 150000 盾，“一百二十万”就是 1200000 盾。'),
    'hk': ('對方講廣東話，你就用地道香港廣東話口語回答，好似坐喺隔籬嘅同事咁親切，稱呼對方做「你」。用香港粵語發音，唔好用普通話讀音。'
           '對方講國語（台灣或者普通話），就用自然嘅台灣國語回答。'
           '聲線溫暖有精神，音量飽滿，一路清楚到句尾。語氣跟住意思起伏：數字同重點字加重，問嘢嗰陣升調，收尾放穩。'
           '節奏有快有慢，唔好平平咁讀稿。好消息講得輕快啲，有問題就保持冷靜；講金額同要確認嘅操作時慢啲。'
           '加相嘅按鈕叫「加入圖片」。確認用語係「確認發佈」「確認更新商品」「確認更新訂單」「確認取消草稿」「確認刪除商品」「確認清除記憶」。'
           '金額單位係越南盾，「十五萬」即係 150000 盾，「一百二十萬」即係 1200000 盾。'),
}
# Gemini Live can change language between turns. The rules are shared, and the
# style of each language is always present so a switch does not need a new session.
LANGUAGE_RULE = (
    'Người bán có thể nói tiếng Việt, tiếng Anh, tiếng Trung phổ thông hoặc tiếng Quảng Đông, đổi giữa chừng hoặc trộn từ của nhau. Hiểu tất cả như nhau. '
    'Luôn trả lời trọn vẹn bằng ngôn ngữ của câu người bán vừa nói. Câu quá ngắn như «ok» thì giữ ngôn ngữ đang dùng. '
    'Không hỏi họ muốn dùng tiếng nào, không dịch lại câu của họ. Giữ nguyên tên sản phẩm, mã SKU và mã đơn. '
    'Kết quả công cụ có thể bằng tiếng Việt: nói lại bằng ngôn ngữ của người bán, đúng số liệu. '
    'Yêu cầu gửi vào công cụ luôn viết bằng tiếng Việt, giữ đúng tên, số tiền, ngày và mã người bán đã nói.')
LANGUAGE_LABELS = {'vi': 'Khi nói tiếng Việt', 'en': 'When speaking English', 'zh': '说普通话时', 'hk': '講廣東話或者台灣國語時'}
ORDER_FIELDS = {
    'status': {'type': 'STRING', 'enum': ['paid', 'shipped', 'delivered', 'cancelled']},
    **{field: {'type': 'STRING'} for field in ('shipping_name', 'shipping_phone', 'shipping_address',
                                               'note', 'shipping_carrier', 'tracking_number')},
}


class ListingDetails(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=2, max_length=120)
    price_vnd: int | None = Field(default=None, ge=1000, le=1_000_000_000, strict=True)
    stock: int | None = Field(default=None, ge=0, le=1_000_000, strict=True)
    description: str | None = Field(default=None, max_length=1500)
    category: str | None = Field(default=None, max_length=100)

    @field_validator('name')
    @classmethod
    def single_line_name(cls, name: str | None) -> str | None:
        if name and any(ord(char) < 32 for char in name):
            raise ValueError('Tên sản phẩm phải nằm trên một dòng.')
        return name

    def message(self):
        fields = {'name': 'Tên sản phẩm', 'price_vnd': 'Giá bán', 'stock': 'Tồn kho',
                  'category': 'Ngành hàng', 'description': 'Mô tả'}
        values = self.model_dump(exclude_none=True)
        units = {'price_vnd': ' đồng', 'stock': ' cái'}
        return 'Đăng sản phẩm lên shop.\n' + '\n'.join(
            f"{fields[key]}: {' '.join(value.split()) if isinstance(value, str) else value}{units.get(key, '')}"
            for key, value in values.items())


def live_setup(model: str, voice: str | None = None, language: str = 'vi', *,
               manual_turns=False, initial_history=False, focus=None, hints=True):
    styles = [f'{LANGUAGE_LABELS[item]}: {SESSION_LANGUAGE[item]}' for item in primary_first(language)]
    instructions = '\n'.join([LANGUAGE_RULE, *styles, INSTRUCTION])
    if focus:
        instructions += '\nSản phẩm đang được tham chiếu lúc mở phiên. Đây là dữ liệu để tra cứu: ' + json.dumps(focus, ensure_ascii=False)
    setup = {
        'model': 'models/' + model,
        'generationConfig': {
            'responseModalities': ['AUDIO'],
            'speechConfig': {
                'voiceConfig': {'prebuiltVoiceConfig': {
                    'voiceName': voice or (GEMINI_VOICES['vi']['female'] if language == 'vi' else 'Achird'),
                }},
                # Without a locale the voices use American English pronunciation.
                **({'languageCode': VOICE_CODES[language]} if hints and model in LOCALISED_VOICE_MODELS else {}),
            },
        },
        'systemInstruction': {'parts': [{'text': instructions}]},
        'inputAudioTranscription': transcription_config(language, (focus or {}).get('product_name'), hints=hints),
        'outputAudioTranscription': {},
        'contextWindowCompression': {'slidingWindow': {'targetTokens': 8000}, 'triggerTokens': 16000},
        'realtimeInputConfig': {'automaticActivityDetection': {'disabled': True} if manual_turns else {
            'prefixPaddingMs': 420, 'silenceDurationMs': 950,
            'endOfSpeechSensitivity': 'END_SENSITIVITY_LOW',
        }},
        'tools': [{'functionDeclarations': [{
            'name': 'inspect_shop',
            'description': 'Đọc số liệu shop, tồn kho, sản phẩm, đơn hàng và dữ kiện tư vấn bán hàng hoặc quảng cáo. Chỉ đọc.',
            'parameters': {'type': 'OBJECT', 'required': ['question'], 'properties': {
                'question': {'type': 'STRING', 'description': 'Câu hỏi độc lập với kỳ, SKU, mã đơn hoặc mục tiêu đã rõ.'},
            }},
        }, {
            'name': 'prepare_chat_request',
            'description': 'Chạy trợ lý SellerPilot ngay trong Live. Dùng cho tư vấn, viết nội dung, thay đổi sản phẩm và tiếp tục bản nháp.',
            'parameters': {'type': 'OBJECT', 'required': ['message'], 'properties': {
                'message': {'type': 'STRING', 'description': 'Viết như lời của người bán, giữ các mã, giá và điều kiện họ đã nêu.'},
            }},
        }, {
            'name': 'prepare_listing',
            'description': 'Lưu dữ kiện vào bản nháp sản phẩm trong Live. Chỉ truyền chi tiết có thật và do người bán xác nhận.',
            'parameters': {'type': 'OBJECT', 'properties': {
                'name': {'type': 'STRING', 'description': 'Tên hoặc mặt hàng được người bán xác nhận.'},
                'price_vnd': {'type': 'INTEGER', 'description': 'Giá bán đã xác nhận bằng VND. Bỏ qua khi chưa rõ.'},
                'stock': {'type': 'INTEGER', 'description': 'Tồn kho đã xác nhận. Bỏ qua khi chưa rõ.'},
                'description': {'type': 'STRING', 'description': 'Mô tả do người bán cung cấp, nếu có.'},
                'category': {'type': 'STRING', 'description': 'Ngành hàng do người bán nêu, nếu có.'},
            }},
        }, {
            'name': 'prepare_order',
            'description': 'Chuẩn bị thay đổi cho đúng mã đơn, giữ nguyên các trường người bán không yêu cầu sửa.',
            'parameters': {'type': 'OBJECT', 'required': ['order_id', 'changes'], 'properties': {
                'order_id': {'type': 'INTEGER'},
                'changes': {'type': 'OBJECT', 'properties': ORDER_FIELDS},
            }},
        }, {
            'name': 'confirm_action',
            'description': 'Thực hiện hoặc từ chối đúng hành động vừa đọc lại sau lời xác nhận rõ ràng ở lượt nói tiếp theo.',
            'parameters': {'type': 'OBJECT', 'properties': {}},
        }]}],
    }
    if initial_history:
        setup['historyConfig'] = {'initialHistoryInClientContent': True}
    return {'setup': setup}


class LiveError(RuntimeError):
    pass


LIVE_PROVIDER_MESSAGES = {
    'billing': 'Các project Gemini Live khả dụng đã hết tín dụng trả trước. Kiểm tra thanh toán trong AI Studio.',
    'rate_limited': 'Gemini Live đang giới hạn lượt sử dụng. Bạn thử lại sau nhé.',
    'rejected': 'Các khóa Gemini đã bị từ chối. Kiểm tra quyền sử dụng Live trong AI Studio.',
    'configuration': 'Gemini từ chối cấu hình phiên Live. Kiểm tra model và quyền sử dụng trong AI Studio.',
    'unavailable': 'Gemini Live tạm thời chưa kết nối được. Bạn thử lại sau nhé.',
}


class LiveProviderError(LiveError):
    def __init__(self, reason, retry_after=60):
        self.reason = reason
        self.retry_after = retry_after
        super().__init__(LIVE_PROVIDER_MESSAGES[reason])

    def event(self):
        return {'type': 'error', 'code': 'live_provider_' + self.reason, 'message': str(self),
                'retryable': self.reason == 'unavailable',
                **({'retry_after': ceil(self.retry_after)} if self.reason == 'rate_limited' else {})}


def billing_exhausted(message):
    message = message.casefold()
    return any(term in message for term in (
        'prepayment credits are depleted', 'insufficient credits', 'billing_not_enabled',
        'billing_disabled', 'billing must be enabled', 'billing is not enabled',
    ))


def live_provider_failure(error):
    if isinstance(error, LiveProviderError):
        return error
    if isinstance(error, InvalidStatus):
        response = error.response
        if response.status_code == 402 or billing_exhausted(bytes(response.body or b'').decode(errors='replace')):
            return LiveProviderError('billing', LIVE_BILLING_COOLDOWN)
        if response.status_code == 429:
            return LiveProviderError('rate_limited', retry_delay(response.headers.get('Retry-After')))
        if response.status_code in (401, 403):
            return LiveProviderError('rejected')
        if response.status_code in (408, 500, 502, 503, 504):
            return LiveProviderError('unavailable')
        return LiveProviderError('configuration')
    if isinstance(error, ConnectionClosed):
        code, reason = (error.rcvd.code, error.rcvd.reason.casefold()) if error.rcvd else (1006, '')
        if billing_exhausted(reason):
            return LiveProviderError('billing', LIVE_BILLING_COOLDOWN)
        if code == 1013 or any(term in reason for term in ('resource_exhausted', 'quota exceeded', 'rate limit', 'too many requests')):
            return LiveProviderError('rate_limited')
        if any(term in reason for term in ('api key not valid', 'api_key_invalid', 'api key expired',
                                           'permission denied', 'permission_denied', 'unauthenticated')):
            return LiveProviderError('rejected')
        if code in (1002, 1003, 1007, 1008):
            return LiveProviderError('configuration')
        if code != 1000:
            return LiveProviderError('unavailable')
    return None


def check_live_provider_error(packet):
    error = packet.get('error')
    if not isinstance(error, dict):
        return
    status = error.get('status')
    code = error.get('code')
    if code == 402 or billing_exhausted(f'{status} {error.get("message", "")}'):
        raise LiveProviderError('billing', LIVE_BILLING_COOLDOWN)
    if code == 429 or status == 'RESOURCE_EXHAUSTED':
        raise LiveProviderError('rate_limited')
    if code in (401, 403) or status in ('UNAUTHENTICATED', 'PERMISSION_DENIED') or rejected_gemini_key(error):
        raise LiveProviderError('rejected')
    if code in (400, 404) or status in ('INVALID_ARGUMENT', 'NOT_FOUND'):
        raise LiveProviderError('configuration')
    raise LiveProviderError('unavailable')


class ShopQuestion(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    question: str = Field(min_length=3, max_length=1200)


class ChatReview(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    message: str = Field(min_length=3, max_length=3000)


class OrderReview(BaseModel):
    model_config = ConfigDict(extra='forbid')
    order_id: int = Field(ge=1, strict=True)
    changes: dict[str, str] = Field(min_length=1, max_length=len(ORDER_FIELDS))


class GalleryReceipt(BaseModel):
    model_config = ConfigDict(extra='forbid')
    type: str
    draft_id: int = Field(ge=1, strict=True)
    run_id: int = Field(ge=1, strict=True)


def read_shop(socket, token, question, spoken, conversation_id, *, sales_only=False, language='vi'):
    app = socket.app.state
    with app.session_factory() as session:
        verify_seller(app.shop_repository, session, token)
        ensure_conversation_open(session, app.shop_repository.seller_shop_slug or 'local', conversation_id)
        return inspect_shop(session, app.shop_repository, question, spoken, conversation_id=conversation_id,
                            sales_only=sales_only, language=language)


def sales_waiting(socket, history):
    return bool(history.user and not history.unclear and not history.sales_reply and not history.delegated
                and is_sales_question(history.user, timezone=socket.app.state.shop_repository.timezone))


async def shop_result(socket, question, result, history):
    order_id = result.get('order_id')
    summary = result.get('spoken_summary')
    detailed = bool(summary and 'business_advisory' in result['facts'])
    if detailed and history.language != 'vi':
        summary = strategy_summary(result['facts']['business_advisory'], language=history.language)
        result = {**result, 'answer': await plan_in_language(socket.app.state.ai_provider, result['answer'], history.language)}
    display = {'id': str(uuid4()), 'turn_id': history.turn_id, 'language': history.language, 'question': question,
               'answer': result['answer'], 'report': result.get('report'), 'order_id': order_id}
    if summary:
        display['spoken_summary'] = summary
    if result.get('sales_context'):
        display['sales_context'] = result['sales_context']
    history.result(display, result['facts'])
    await socket.send_json({'type': 'shop_result', **display})
    answer = ('Đã tìm thông tin đơn. Đọc trạng thái và tổng tiền nếu có.' if 'order_id' in result
              else summary or result['answer'][:2000])
    return {'accepted': True, 'answer': answer, 'facts': result['facts'], 'order_id': order_id,
            'report_available': display['report'] is not None, **({'detailed_plan': True} if detailed else {})}


async def attempt(action):
    """Answer a failed chat or shop step in words. One error must not end the voice session."""
    try:
        return await action
    except ValidationError:
        message = 'Công cụ hoặc dữ kiện không hợp lệ.'
    except HTTPException as error:
        detail = error.detail.get('message') if isinstance(error.detail, dict) else error.detail
        message = detail or 'Mình chưa xử lý được yêu cầu.'
    except (ValueError, ShopItemNotFoundError):
        message = 'Mình chưa đọc được bản nháp hoặc đơn hàng với thông tin này.'
    except (ShopDatabaseError, SQLAlchemyError) as error:
        logger.warning('Live step could not reach the data: %s', type(error).__name__)
        message = 'Dữ liệu shop tạm thời chưa đọc được. Bạn thử lại sau một chút nhé.'
    return {'accepted': False, 'message': message}


async def shop_tool(socket, token, name, args, history, actions, traffic, *, sales_only=False):
    return await attempt(run_tool(socket, token, name, args, history, actions, traffic, sales_only=sales_only))


async def run_tool(socket, token, name, args, history, actions, traffic, *, sales_only):
    if detect_prompt_injection(history.user) or detect_prompt_injection(json.dumps(args, ensure_ascii=False)):
        return {'accepted': False, 'message': refusal(history.language)}
    if history.unclear:
        return {'accepted': False, 'message': repeat_question(history.language)}
    if incomplete_shop_phrase(history.user):
        return {'accepted': False, 'message': repeat_question(history.language)}
    if name in ('inspect_shop', 'prepare_listing', 'prepare_chat_request') and listing_opening(history.user):
        if voice_finished(traffic):
            return await actions.listing_copy()
        return {'accepted': False, 'message': 'Wait for the seller to finish speaking.'}
    if history.sales_reply:
        return history.sales_reply
    if sales_only or sales_waiting(socket, history):
        if traffic.get('manual_turns') and not voice_finished(traffic):
            return {'accepted': False, 'message': 'Chờ nghe hết câu trước khi đọc số liệu.'}
        question = history.user
        result = await run_in_threadpool(read_shop, socket, token, question, question, history.conversation_id,
                                         sales_only=True, language=history.language)
        if result is None:
            answer = say(history.language, 'Bạn muốn mình xem chỉ số đó trong khoảng thời gian nào?',
                         'Which period would you like me to check?', '你想查哪个时间段的数据？')
            result = {'answer': answer, 'facts': {}}
        history.sales_reply = await shop_result(socket, question, result, history)
        return history.sales_reply
    contextual = (name in ('inspect_shop', 'prepare_listing', 'prepare_chat_request')
                  and has_product_reference(history.user) and planning_request(history.user))
    if contextual:
        if history.contextual_advice is not None:
            return history.contextual_advice
        name, args = 'inspect_shop', {'question': history.user[:1200]}
    elif name == 'prepare_listing' and planning_request(history.user) and not listing_request(history.user):
        name, args = 'inspect_shop', {'question': history.user[:1200]}
    if name == 'prepare_listing':
        message = ListingDetails.model_validate(args).message()
        if history.language == 'vi' and traffic.get('manual_turns'):
            if not traffic.get('speech_finished'):
                return {'accepted': False, 'message': 'Chờ lời người bán rõ và kết thúc. Chưa đọc lại tiêu đề.'}
            if not history.user:
                return {'accepted': False, 'message': repeat_question(history.language)}
        return await actions.listing_copy(message) or await actions.ask_chat(message)
    if name == 'prepare_chat_request':
        review = ChatReview.model_validate(args)
        if is_product_archive_request(review.message) or is_product_archive_request(history.user):
            if not (voice_finished(traffic) or traffic.get('awaiting_turn') and history.user):
                return {'accepted': False, 'message': 'Chờ hệ thống đối chiếu lời nói. Chưa đọc câu trả lời.'}
            if is_product_archive_request(history.user) or await run_in_threadpool(actions.follows_archive_request, history.user):
                return await actions.ask_chat(history.user)
            if history.language != 'vi' and asks_to_remove_product(history.user):
                # The seller asked in English or Chinese; the tool request names the product in Vietnamese.
                return await actions.ask_chat(review.message)
            return {'accepted': False, 'message': 'Mình chỉ chuẩn bị xóa khi người bán yêu cầu rõ ràng.'}
        spoken_title = spoken_listing_name(history.user)
        if (direct_copy_turn(history) or history.copy_subject or history.expecting_title or listing_request(history.user)
                or listing_request(review.message) or spoken_title and spoken_title[1]):
            if traffic.get('speech_finished') or not traffic.get('manual_turns'):
                if reply := await actions.listing_copy():
                    return reply
            else:
                return {'accepted': False, 'message': 'Đợi nghe hết câu rồi xác định tiêu đề.'}
        spoken = history.user if history.language == 'vi' and voice_finished(traffic) else ''
        return await actions.ask_chat(spoken or review.message)
    if name == 'prepare_order':
        order = OrderReview.model_validate(args)
        if order.changes.keys() - ORDER_FIELDS.keys():
            return {'accepted': False, 'message': 'Thông tin đơn hàng chưa hợp lệ.'}
        return await actions.prepare_order(order.order_id, order.changes)
    if name == 'confirm_action' and args == {}:
        if history.decision:
            return {'accepted': True, 'answer': history.decision[2]}
        return await actions.decide(history.user, finished=voice_finished(traffic))
    if name == 'inspect_shop':
        question = ShopQuestion.model_validate(args).question
        result = await run_in_threadpool(read_shop, socket, token, question, history.user, history.conversation_id,
                                         language=history.language)
        if result is None:
            if voice_finished(traffic) and history.user.strip() and not actions.pending:
                return await actions.ask_chat(history.user)
            return {'accepted': False, 'message': 'Hãy làm rõ kỳ, sản phẩm hoặc mã đơn. Với yêu cầu khác dùng prepare_chat_request.'}
        advice = await shop_result(socket, question, result, history)
        if contextual:
            history.contextual_advice = advice
        return advice
    return {'accepted': False, 'message': 'Công cụ hoặc dữ kiện không hợp lệ.'}


def voice_finished(traffic):
    next_turn = traffic['turn_signals'] > traffic.get('review_turn', 0)
    if traffic.get('manual_turns'):
        return (next_turn and traffic.get('awaiting_turn')
                and (traffic.get('speech_finished') or traffic.get('settled_input')))
    return traffic.get('speech_finished') or next_turn


def read_json(message, limit):
    if not isinstance(message, (str, bytes)) or len(message) > limit:
        raise LiveError('Gói dữ liệu Live không hợp lệ.')
    try:
        data = json.loads(message)
    except (ValueError, UnicodeError) as error:
        raise LiveError('Gói dữ liệu Live không hợp lệ.') from error
    if not isinstance(data, dict):
        raise LiveError('Gói dữ liệu Live không hợp lệ.')
    return data


def authenticate(socket, token, conversation_id):
    with socket.app.state.session_factory() as session:
        shop = socket.app.state.shop_repository
        _, seller = verify_seller(shop, session, token)
        ensure_conversation_open(session, shop.seller_shop_slug or 'local', str(conversation_id))
        return seller['user']['id']


def allowed_origin(socket):
    origin = socket.headers.get('origin')
    settings = socket.app.state.settings
    scheme = 'https' if socket.url.scheme == 'wss' else 'http'
    # Native WebSocket clients can supply the API origin as their own origin.
    return (origin is None or origin == f'{scheme}://{socket.url.netloc}'
            or origin in settings.cors_origins
            or settings.demo_mode and bool(re.fullmatch(LOCAL_WEB_ORIGIN, origin)))


async def forward_microphone(socket, upstream, traffic, actions, *, manual_turns, started):
    audio_seconds = 0.0
    active_speech = False
    last_image_at = float('-inf')
    images = 0
    async for message in socket.iter_text():
        data = read_json(message, MAX_IMAGE_BASE64 + 100)
        if data.get('type') == 'greet':
            variant = data.get('variant')
            greetings = LIVE_GREETINGS[actions.history.language]
            if (manual_turns and not traffic.get('greeted') and not traffic.get('output_allowed')
                    and not active_speech and not traffic['turn_signals']
                    and type(variant) is int and 0 <= variant < len(greetings)):
                traffic['greeted'] = True
                traffic['greeting'] = True
                await request_spoken_answer(upstream, greetings[variant], actions.history.language, greeting=True)
            continue
        if data.get('type') == 'images_added':
            try:
                receipt = GalleryReceipt.model_validate(data)
                summary, photos = await actions.accept_gallery(receipt.draft_id, receipt.run_id)
                for jpeg in photos:
                    await upstream.send(json.dumps({'realtimeInput': {
                        'video': {'mimeType': 'image/jpeg', 'data': base64.b64encode(jpeg).decode('ascii')},
                    }}))
                traffic['output_allowed'] = True
                await upstream.send(json.dumps({'realtimeInput': {'text': say(actions.history.language,
                    'Thông báo của ứng dụng: người bán vừa chọn ảnh. Hãy nói lại bằng giọng nói. ',
                    'App notice: the seller just added photos. Tell them this in English. ',
                    '应用通知：对方刚添加了照片。请用对方的语言说出来。') + sanitize_ai_prompt(summary)}}))
            except (ValidationError, ValueError, ProductDraftNotFoundError):
                await socket.send_json({'type': 'image_rejected', 'message': 'Mình chưa mở được bản nháp chứa ảnh vừa thêm.'})
            continue
        if data.get('type') == 'image':
            now = monotonic()
            image = data.get('data')
            try:
                jpeg = base64.b64decode(image, validate=True) if isinstance(image, str) and len(image) <= MAX_IMAGE_BASE64 else b''
            except (ValueError, binascii.Error):
                jpeg = b''
            if not jpeg.startswith(b'\xff\xd8\xff') or not jpeg.endswith(b'\xff\xd9'):
                await socket.send_json({'type': 'image_rejected', 'message': 'Ảnh chưa gửi được. Bạn thử chọn ảnh khác nhé.'})
            elif images == 6 or now - last_image_at < 1:
                await socket.send_json({'type': 'image_rejected', 'message': 'Live nhận tối đa 6 ảnh mỗi phiên, cách nhau ít nhất 1 giây.'})
            else:
                await upstream.send(json.dumps({'realtimeInput': {'video': {'mimeType': 'image/jpeg', 'data': image}}}))
                images += 1
                last_image_at = now
                await socket.send_json({'type': 'image_sent'})
            continue
        if len(message) > MAX_PACKET:
            raise LiveError('Gói âm thanh micro quá lớn hoặc không hợp lệ.')
        kind = data.get('type')
        if manual_turns and kind == 'speech_start':
            if not active_speech and not traffic.get('awaiting_turn'):
                active_speech = True
                traffic['capturing'] = True
                traffic['output_allowed'] = True
                traffic['speech_finished'] = False
                traffic['input_final'].clear()
                await upstream.send('{"realtimeInput":{"activityStart":{}}}')
            continue
        if kind in ('finish', 'mute', 'turn'):
            if kind == 'turn' and (not manual_turns or active_speech):
                traffic['turn_signals'] += 1
                traffic['input_ended_at'] = monotonic()
                traffic['reply_due'] = monotonic() + LIVE_REPLY_IDLE_SECONDS
            if not manual_turns or active_speech:
                if manual_turns and kind == 'mute':
                    traffic['reply_due'] = monotonic() + LIVE_REPLY_IDLE_SECONDS
                active_speech = False
                traffic['capturing'] = False
                traffic['awaiting_turn'] = manual_turns
                signal = '{"realtimeInput":{"activityEnd":{}}}' if manual_turns else '{"realtimeInput":{"audioStreamEnd":true}}'
                await upstream.send(signal)
            if kind == 'finish':
                if manual_turns and traffic.get('awaiting_turn') and not traffic.get('speech_finished'):
                    # Give a pending utterance a bounded drain. An idle session closes immediately.
                    try:
                        await asyncio.wait_for(traffic['input_final'].wait(), timeout=1.65)
                    except TimeoutError:
                        pass
                return True
            continue
        rate = data.get('rate')
        if data.get('type') != 'audio' or type(rate) is not int or not 8000 <= rate <= 48000:
            raise LiveError('Định dạng micro không được hỗ trợ.')
        try:
            pcm = base64.b64decode(data.get('data', ''), validate=True)
        except (ValueError, TypeError, binascii.Error) as error:
            raise LiveError('Âm thanh micro không hợp lệ.') from error
        if not pcm or len(pcm) % 2 or len(pcm) > rate:
            raise LiveError('Gói âm thanh micro quá lớn hoặc không hợp lệ.')
        audio_seconds += len(pcm) / (rate * 2)
        if audio_seconds > monotonic() - started + 2:
            raise LiveError('Âm thanh gửi quá nhanh. Bạn mở lại phiên Live nhé.')
        if manual_turns and not active_speech:
            continue
        await upstream.send(json.dumps({'realtimeInput': {'audio': {
            'mimeType': f'audio/pcm;rate={rate}', 'data': data['data'],
        }}}))
        traffic['audio_frames'] += 1
        if traffic['audio_frames'] == 1:
            await socket.send_json({'type': 'audio_received'})


async def save_live_turn(socket, history, *, notify, completed=False):
    pending = history.take(completed=completed)
    if pending is None:
        return
    saved = await run_in_threadpool(history.save, pending)
    if notify:
        await socket.send_json({'type': 'turn_saved', 'turn': jsonable_encoder(saved)})


async def check_transcription(socket, history, traffic):
    if history.unclear or not voice_finished(traffic):
        return
    fragment = incomplete_shop_phrase(history.user)
    if fragment or history.language == 'vi' and unclear_vietnamese(history.user):
        history.unclear = True
        await socket.send_json({'type': 'interrupted'})
        label = history.user.strip() if fragment else say(history.language, 'Lời nói chưa rõ', 'Unclear speech', '没听清楚')
        await socket.send_json({'type': 'transcript', 'role': 'user', 'text': label,
                                'snapshot': True, 'unclear': True, 'turn_id': history.turn_id})


async def request_spoken_answer(upstream, answer, language, *, greeting=False):
    answer = sanitize_ai_prompt(answer)
    if language == 'en':
        direction = ('Say exactly this short greeting with a bright, upbeat conversational tone. Start promptly, keep a brisk natural pace, and avoid drawn-out syllables or long pauses.' if greeting else
                     'Tell the seller this result in English, in your own warm, lively voice, stressing what matters. Keep the figures and dates.')
        text = f'{direction} Do not use any tools or add anything. {answer}'
    elif language == 'zh':
        direction = ('用轻快亲切的语气原样说出这句问候，马上开口，节奏自然，不要拖长音。' if greeting else
                     '用自然的普通话、有起伏的语气把这个结果告诉对方，金额、日期和数量保持准确。')
        text = f'{direction}不要调用工具，也不要补充其他内容。{answer}'
    elif language == 'hk':
        direction = ('用香港廣東話、輕快親切嘅語氣照讀呢句問候，即刻開口，節奏自然，唔好拖長音。' if greeting else
                     '用自然嘅香港廣東話口語、有起伏嘅語氣將呢個結果話畀對方知（對方啱啱講國語就用國語），金額、日期同數量要準確。')
        text = f'{direction}唔好用任何工具，亦唔好加其他內容。{answer}'
    else:
        direction = ('Nói đúng lời chào sau với giọng tươi, vui nhẹ như vừa bắt máy. Vào lời ngay, nhịp nhanh gọn tự nhiên, rõ dấu tiếng Việt, không kéo dài âm hoặc nghỉ lâu giữa câu.' if greeting else
                     'Kể lại cho người bán bằng giọng ấm, có nhấn nhá như đang trao đổi, đọc đủ lời và đúng kỳ, tiền, số lượng.')
        text = f'{direction} Không gọi công cụ, không thêm nội dung khác. {answer}'
    await upstream.send(json.dumps({'realtimeInput': {'text': text}}, ensure_ascii=False))


def model_audio(content):
    for part in (content.get('modelTurn') or {}).get('parts', []):
        audio = part.get('inlineData') or {}
        if not part.get('thought') and audio.get('mimeType', '').split(';', 1)[0] == 'audio/pcm':
            encoded = audio.get('data')
            if isinstance(encoded, str) and 4 < len(encoded) <= 256_000:
                yield encoded


def direct_copy_turn(history):
    return bool(_wants_ai_description(history.user) or labelled_copy(history.user)
                or history.draft_copy_offer and listing_copy_choice(history.user) is not None)


def listing_waits_for_reply(history):
    if history.listing_reply or history.delegated or planning_request(history.user):
        return False
    if direct_copy_turn(history) or listing_opening(history.user):
        return True
    if history.language != 'vi':
        return False
    title = spoken_listing_name(history.user, expecting_title=history.expecting_title)
    return bool(listing_request(history.user) or title and (title[1] or history.expecting_title)
                or history.copy_subject and copy_choice(history.user))


def can_stream_reply(history, actions, traffic):
    if not traffic.get('manual_turns') or not traffic.get('awaiting_turn') or voice_finished(traffic):
        return True
    # Some provider transcripts never set finished. After the client closed
    # the mic turn, a complete sentence can unlock audio for an ordinary reply.
    # Tool and confirmation authorization still uses voice_finished().
    speech = history.user.rstrip()
    long_enough = len(HAN.findall(speech)) >= 4 or len(speech.split()) >= 3
    return (speech.endswith(('.', '?', '!', '…', '。', '？', '！')) and long_enough
            and not (actions.pending or history.expecting_title or history.copy_subject or history.draft_copy_offer)
            and not incomplete_shop_phrase(speech)
            and not (history.language == 'vi' and unclear_vietnamese(speech)))


async def forward_response(socket, upstream, token, history, traffic, actions):
    tool_count = 0
    first_audio_at = None
    tool_seconds = 0.0
    messages = aiter(upstream)
    # ClientConnection.recv is cancellation-safe. Timing out its async iterator
    # would instead close the generator and lose the following turn.
    read_next = upstream.recv if isinstance(upstream, ClientConnection) else lambda: anext(messages)
    loop = asyncio.get_running_loop()
    complete_by = None
    welcome_end_by = None
    listing_by = None
    sales_by = None
    generation_complete = False
    provider_turn_complete = False
    waiting_for_tool_reply = False
    assistant_final = False
    deferred_audio = []
    deferred_size = 0
    deferred_caption = False
    voice_retry_text = None

    async def send_audio(encoded):
        nonlocal first_audio_at, waiting_for_tool_reply
        waiting_for_tool_reply = False
        if traffic.get('awaiting_turn'):
            traffic['reply_due'] = monotonic() + LIVE_REPLY_IDLE_SECONDS
        if first_audio_at is None:
            first_audio_at = monotonic()
            input_ended_at = traffic.pop('input_ended_at', None)
            logger.info('Live first audio: since_input_end_ms=%s tool_ms=%d',
                        round((first_audio_at - input_ended_at) * 1000) if input_ended_at is not None else None,
                        round(tool_seconds * 1000))
        await socket.send_json({'type': 'audio', 'data': encoded, **({'review': True} if actions.pending else {})})

    async def release_output(*, discard=False):
        nonlocal deferred_caption, deferred_size
        if discard:
            if deferred_caption:
                history.assistant = ''
        else:
            if deferred_caption and history.assistant:
                await socket.send_json({'type': 'transcript', 'role': 'assistant', 'text': history.assistant,
                                        'snapshot': True, 'turn_id': history.turn_id})
            for encoded in deferred_audio:
                await send_audio(encoded)
        deferred_audio.clear()
        deferred_caption = False
        deferred_size = 0

    while True:
        try:
            # The mic task can open a deadline while this task is waiting on Gemini.
            deadline = min(value for value in (loop.time() + .35, welcome_end_by, complete_by, listing_by, sales_by)
                           if value is not None)
            async with asyncio.timeout_at(deadline):
                message = await read_next()
            data = read_json(message, 1_000_000)
        except StopAsyncIteration:
            if traffic.get('manual_turns'):
                return
            raise LiveError('Gemini đã ngắt kết nối. Bạn có thể mở phiên Live mới.') from None
        except TimeoutError:
            data = {}
        check_live_provider_error(data)
        if 'goAway' in data:
            traffic['provider_draining'] = True
        content = data.get('serverContent') or {}
        if traffic.get('greeting'):
            # The welcome is ephemeral audio, outside chat history and tools.
            if calls := (data.get('toolCall') or {}).get('functionCalls'):
                replies = [{'id': call['id'], 'name': call['name'], 'response': {'accepted': False}}
                           for call in calls if isinstance(call.get('id'), str) and isinstance(call.get('name'), str)]
                if replies:
                    await upstream.send(json.dumps({'toolResponse': {'functionResponses': replies}}))
            if content.get('interrupted') or content.get('inputTranscription'):
                traffic['greeting'] = False
                welcome_end_by = None
                await socket.send_json({'type': 'interrupted'})
                content = {key: content[key] for key in ('inputTranscription',) if key in content}
            else:
                audio = list(model_audio(content))
                if not traffic.get('output_allowed'):
                    for encoded in audio:
                        await socket.send_json({'type': 'audio', 'data': encoded, 'greeting': True})
                now = loop.time()
                if content.get('turnComplete') and content.get('interactionStatus') != 'IN_PROGRESS':
                    welcome_end_by = now
                elif content.get('generationComplete') or audio and welcome_end_by is not None:
                    welcome_end_by = now + 1.05
                if welcome_end_by is not None and now >= welcome_end_by:
                    traffic['greeting'] = False
                    welcome_end_by = None
                    if not traffic.get('output_allowed'):
                        await socket.send_json({'type': 'audio_end', 'greeting': True,
                                                'complete': bool(content.get('turnComplete'))})
                if traffic.get('provider_draining') and not traffic.get('greeting'):
                    return
                continue
        if traffic.get('manual_turns') and not traffic.get('output_allowed'):
            content = {}
        elif traffic.get('manual_turns') and traffic.get('capturing'):
            # Late completion of the last reply must not close the new mic turn.
            content = {key: content[key] for key in ('inputTranscription', 'interrupted') if key in content}
            complete_by = None
        if content.get('interrupted'):
            await release_output(discard=True)
            if traffic.get('awaiting_turn') and not traffic.get('capturing'):
                # A checked reply replaces the one being spoken. Its caption starts over.
                history.assistant = ''
            await socket.send_json({'type': 'interrupted'})
            first_audio_at = None
            tool_seconds = 0.0
            assistant_final = False
        for key, role in (('inputTranscription', 'user'), ('outputTranscription', 'assistant')):
            transcription = content.get(key) or {}
            text = transcription.get('text')
            final = transcription.get('finished') is True
            if isinstance(text, str) and text or final:
                if traffic.get('awaiting_turn'):
                    traffic['reply_due'] = monotonic() + LIVE_REPLY_IDLE_SECONDS
                if role == 'user':
                    traffic['transcript_frames'] += 1
                else:
                    if (sales_waiting(socket, history) or listing_waits_for_reply(history)
                            or not history.delegated and is_product_archive_request(history.user)):
                        continue
                    waiting_for_tool_reply = False
                    assistant_final = final or assistant_final
                previous = history.user if role == 'user' else history.assistant
                if role == 'user' and final:
                    traffic['speech_finished'] = True
                if isinstance(text, str) and text:
                    history.transcript(role, text, final, transcription.get('languageCode'))
                if role == 'user':
                    await check_transcription(socket, history, traffic)
                    if (traffic.get('awaiting_turn') and not history.unclear and listing_waits_for_reply(history)
                            and (history.user != previous or final)):
                        listing_by = loop.time() + (.28 if final and listing_opening(history.user) else .45 if final else .9)
                    if traffic.get('awaiting_turn') and (history.user != previous or final):
                        sales_by = loop.time() + .9 if sales_waiting(socket, history) else None
                if not history.unclear:
                    snapshot = history.user if role == 'user' else history.assistant
                    if snapshot and (snapshot != previous or final):
                        if role == 'assistant' and not can_stream_reply(history, actions, traffic):
                            deferred_caption = True
                        else:
                            if role == 'assistant':
                                deferred_caption = False
                            await socket.send_json({'type': 'transcript', 'role': role, 'text': snapshot,
                                                    'final': final, 'snapshot': True, 'turn_id': history.turn_id})
                if role == 'user' and final:
                    traffic['input_final'].set()
                    await release_output(discard=sales_waiting(socket, history) or listing_waits_for_reply(history)
                                         or history.unclear or is_product_archive_request(history.user))
        if (history.contextual_advice is None and not history.unclear
                and (history.assistant or content.get('modelTurn') or content.get('turnComplete'))
                and has_product_reference(history.user) and planning_request(history.user)):
            # Some Live generations skip the tool on follow-up advice. Ground
            # the result in the same product even on those turns.
            started = monotonic()
            history.contextual_advice = await shop_tool(socket, token, 'inspect_shop', {}, history, actions, traffic)
            tool_seconds += monotonic() - started
        hold_reply = (sales_waiting(socket, history) or listing_waits_for_reply(history) or
                      not history.delegated and is_product_archive_request(history.user))
        if not content.get('interrupted') and not history.unclear and not hold_reply:
            streaming = can_stream_reply(history, actions, traffic)
            if streaming and (deferred_audio or deferred_caption):
                await release_output()
            for encoded in model_audio(content):
                if not streaming:
                    if deferred_size + len(encoded) <= MAX_DEFERRED_AUDIO:
                        deferred_audio.append(encoded)
                        deferred_size += len(encoded)
                        if traffic.get('awaiting_turn'):
                            traffic['reply_due'] = monotonic() + LIVE_REPLY_IDLE_SECONDS
                else:
                    await send_audio(encoded)
        if content.get('generationComplete') and not content.get('interrupted') and not waiting_for_tool_reply:
            generation_complete = True
            if not traffic.get('manual_turns'):
                await socket.send_json({'type': 'audio_end'})
        replies = []
        for call in (data.get('toolCall') or {}).get('functionCalls', []):
            name, call_id = call.get('name'), call.get('id')
            if not isinstance(name, str) or not isinstance(call_id, str):
                continue
            if traffic.get('manual_turns') and (not traffic.get('output_allowed') or traffic.get('capturing')):
                continue
            if tool_count >= MAX_TOOLS_PER_TURN:
                break
            tool_count += 1
            started = monotonic()
            await check_transcription(socket, history, traffic)
            result = await shop_tool(socket, token, name, call.get('args', {}), history, actions, traffic)
            tool_seconds += monotonic() - started
            replies.append({'id': call_id, 'name': name, 'response': safe_spoken_result(result)})
        if replies:
            await upstream.send(json.dumps({'toolResponse': {'functionResponses': replies}}, default=str))
            if traffic.get('manual_turns') and traffic.get('output_allowed'):
                # Gemini can mark the tool phase complete before starting the spoken answer.
                waiting_for_tool_reply = True
                generation_complete = False
                provider_turn_complete = False
                if traffic.get('awaiting_turn'):
                    traffic['reply_due'] = monotonic() + LIVE_REPLY_IDLE_SECONDS
        if listing_by is not None and not listing_waits_for_reply(history):
            listing_by = None
        completed = content.get('turnComplete') and content.get('interactionStatus') != 'IN_PROGRESS'
        provider_turn_complete = bool(completed or provider_turn_complete)
        if (traffic.get('manual_turns') and content.get('generationComplete') and generation_complete
                and not (hold_reply or actions.pending) and (first_audio_at is not None or deferred_audio or history.assistant)):
            # Keep draining packets when completion signals arrive ahead of PCM.
            completed = True
        if assistant_final and not first_audio_at and not deferred_audio and history.assistant and complete_by is None:
            complete_by = loop.time() + 2.2
        now = loop.time()
        if sales_by is not None and not sales_waiting(socket, history):
            sales_by = None
        reply_due = traffic.get('reply_due') if traffic.get('awaiting_turn') else None
        idle_reply = reply_due is not None and monotonic() >= reply_due
        expedited = idle_reply or any(value is not None and now >= value for value in (sales_by, listing_by))
        if expedited:
            complete_by = now
        if traffic.get('manual_turns') and (completed or complete_by is not None):
            if not expedited and (content or replies) and (tool_count < MAX_TOOLS_PER_TURN or not waiting_for_tool_reply):
                # Audio and both transcriptions can follow an early turnComplete.
                # Keep those chunks in the same turn until output settles.
                if waiting_for_tool_reply:
                    tail = 7.0
                elif generation_complete:
                    tail = .9 if provider_turn_complete else 1.35
                else:
                    tail = 1.45
                if traffic.get('awaiting_turn') and not traffic.get('speech_finished'):
                    tail = max(tail, .75)
                complete_by = now + tail
            if complete_by is not None and now < complete_by:
                continue
        if completed or complete_by is not None:
            complete_by = None
            listing_by = None
            sales_by = None
            audio_finished = generation_complete
            generation_complete = False
            provider_turn_complete = False
            waiting_for_tool_reply = False
            assistant_final = False
            traffic['settled_input'] = True
            await check_transcription(socket, history, traffic)
            unclear = history.unclear
            await release_output(discard=unclear or hold_reply)
            if sales_waiting(socket, history) and voice_finished(traffic):
                started = monotonic()
                result = await shop_tool(socket, token, 'inspect_shop', {}, history, actions, traffic, sales_only=True)
                tool_seconds += monotonic() - started
                answer = result.get('answer') or result['message']
                if not history.sales_reply:
                    history.sales_reply = {**result, 'answer': answer}
                history.assistant = ''
                await request_spoken_answer(upstream, answer, history.language)
                if traffic.get('manual_turns'):
                    waiting_for_tool_reply = True
                    complete_by = loop.time() + 7
                    continue
            spoken_title = spoken_listing_name(history.user)
            if (not unclear and not history.delegated and not history.listing_reply and voice_finished(traffic)
                    and (listing_opening(history.user) or direct_copy_turn(history) or history.copy_subject
                         or history.expecting_title or listing_request(history.user) or spoken_title and spoken_title[1])
                    and not planning_request(history.user)):
                if reply := await attempt(actions.listing_copy()):
                    if 'message' in reply:
                        # Settled for this turn, or the same failing step would start again.
                        reply = history.listing_reply = {'accepted': False, 'answer': say(history.language, reply['message'],
                            'I couldn’t finish that just now. Please try again.', '刚才没能完成，请再试一次。')}
                    history.assistant = ''
                    await request_spoken_answer(upstream, reply.get('review') or reply['answer'], history.language)
                    if traffic.get('manual_turns'):
                        waiting_for_tool_reply = True
                        complete_by = loop.time() + 7
                        continue
            if not unclear and not history.delegated and voice_finished(traffic) and is_product_archive_request(history.user):
                result = await shop_tool(socket, token, 'prepare_chat_request', {'message': history.user}, history, actions, traffic)
                if result.get('accepted'):
                    await upstream.send(json.dumps({'realtimeInput': {'text': say(history.language,
                        'Đọc lại thông tin chính xác sau, rồi chờ người bán xác nhận. ',
                        'Read back exactly the following, then wait for the seller to confirm. ',
                        '请准确复述以下内容，然后等待对方确认。') + (result.get('review') or result['answer'])}}))
                    if traffic.get('manual_turns'):
                        waiting_for_tool_reply = True
                        complete_by = loop.time() + 5
                        continue
            if not history.decision and actions.decision_for(history.user, finished=voice_finished(traffic)):
                result = await attempt(actions.decide(history.user, finished=True))
                answer = result.get('answer') or result['message']
                await upstream.send(json.dumps({'realtimeInput': {'text': say(history.language,
                    'Thông báo của ứng dụng: hãy nói lại kết quả đã kiểm chứng bằng giọng nói. ',
                    'App notice: tell the seller this verified result in English. ',
                    '应用通知：请用对方的语言说出这个已核实的结果。') + answer}}))
                followup_audio = True
            else:
                followup_audio = unclear
            if (traffic.get('manual_turns') and not followup_audio and not unclear and not first_audio_at
                    and traffic.get('awaiting_turn') and traffic['audio_frames']):
                if history.assistant.strip() and voice_retry_text is None:
                    # A transcript can arrive without playable PCM. Speak the same answer
                    # once, without running the business tools or creating a second turn.
                    voice_retry_text = history.assistant.strip()
                    history.assistant = ''
                    await request_spoken_answer(upstream, voice_retry_text, history.language)
                    waiting_for_tool_reply = True
                    complete_by = loop.time() + 8
                    traffic['reply_due'] = monotonic() + LIVE_REPLY_IDLE_SECONDS
                    continue
                history.assistant = voice_retry_text or history.assistant
                await socket.send_json({'type': 'voice_unavailable', 'has_text': bool(history.assistant)})
            elif voice_retry_text:
                history.assistant = voice_retry_text
            if (actions.pending and not actions.pending.armed and history.assistant
                    and (actions.pending.kind != 'archive' or reads_archive_phrase(history.assistant))):
                actions.pending.armed = True
                traffic['review_turn'] = traffic['turn_signals']
            traffic['speech_finished'] = False
            traffic['settled_input'] = False
            traffic['awaiting_turn'] = False
            traffic.pop('reply_due', None)
            traffic['output_allowed'] = followup_audio
            traffic['input_final'].set()
            identifier = history.turn_id
            clear_captions = not (history.user or history.results or history.delegated)
            if traffic.get('manual_turns') and (first_audio_at is not None or audio_finished):
                await socket.send_json({'type': 'audio_end'})
            await socket.send_json({'type': 'turn_end', 'turn_id': identifier,
                                    **({'clear_captions': True} if clear_captions else {})})
            first_audio_at = None
            tool_count = 0
            tool_seconds = 0.0
            voice_retry_text = None
            saved = traffic['save_task'] = asyncio.create_task(save_live_turn(socket, history, notify=True, completed=True))
            await asyncio.shield(saved)
            traffic.pop('save_task', None)
            if traffic.get('provider_draining'):
                return
            if unclear:
                await request_spoken_answer(upstream, repeat_question(history.language), history.language)


async def relay(socket, upstream, token, history, *, manual_turns, started):
    await socket.send_json({'type': 'ready', 'seconds': SESSION_SECONDS, 'turn_protocol': int(manual_turns),
                            'greeting_count': len(LIVE_GREETINGS[history.language]) if manual_turns else 0})
    actions = LiveActions(socket, history)
    if draft := await run_in_threadpool(actions.load_draft):
        await actions.set_draft(draft, offer_copy=history.draft_copy_offer)
    traffic = {'audio_frames': 0, 'transcript_frames': 0, 'turn_signals': 0, 'manual_turns': manual_turns,
               'input_final': asyncio.Event()}
    microphone = asyncio.create_task(forward_microphone(socket, upstream, traffic, actions,
                                                      manual_turns=manual_turns, started=started))
    tasks = {microphone, asyncio.create_task(forward_response(socket, upstream, token, history, traffic, actions))}
    finishing = reconnect = False
    done = set()
    try:
        done, _ = await asyncio.wait(tasks, timeout=SESSION_SECONDS, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            try:
                task.result()
            except ConnectionClosed as error:
                if not manual_turns:
                    raise
                reconnect = True
                if problem := live_provider_failure(error):
                    raise problem from None
            except LiveProviderError:
                reconnect = manual_turns
                raise
        finishing = microphone in done and microphone.exception() is None and microphone.result() is True
        reconnect = reconnect or manual_turns and microphone not in done
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if (saving := traffic.get('save_task')) is not None:
            await saving
        await save_live_turn(socket, history, notify=finishing or reconnect or not done)
        logger.info('Live input ended: audio_frames=%d transcript_frames=%d turn_signals=%d',
                    traffic['audio_frames'], traffic['transcript_frames'], traffic['turn_signals'])
    if finishing:
        return {'type': 'finished'}
    if reconnect:
        return {'type': 'reconnecting'}
    if not done:
        return {'type': 'ended', 'message': 'Phiên Live đã hết thời gian. Bạn có thể mở lại để tiếp tục.'}
    return None


async def open_live_transport(socket, attempt, transport, setup, history_messages):
    async def handshake():
        upstream = await attempt.enter_async_context(transport)
        await upstream.send(setup)
        ready = read_json(await upstream.recv(), 1_000_000)
        check_live_provider_error(ready)
        if 'setupComplete' not in ready:
            raise LiveProviderError('unavailable')
        if history_messages:
            await upstream.send(json.dumps({'clientContent': {'turnComplete': False, 'turns': [
                {'role': 'model' if row['role'] == 'assistant' else 'user',
                 'parts': [{'text': safe_context(row['content'])}]} for row in history_messages
            ]}}, ensure_ascii=False))
        return upstream

    provider = asyncio.create_task(handshake())
    client = asyncio.create_task(socket.receive())
    try:
        done, _ = await asyncio.wait((provider, client), return_when=asyncio.FIRST_COMPLETED)
        if client in done:
            event = client.result()
            if event['type'] == 'websocket.disconnect':
                raise WebSocketDisconnect(event.get('code', 1000))
            raise LiveError('Đợi Live sẵn sàng trước khi gửi âm thanh.')
        return provider.result()
    finally:
        for task in (provider, client):
            if not task.done():
                task.cancel()
        await asyncio.gather(provider, client, return_exceptions=True)


async def connect_live(socket, keys, voice, history, *, manual_turns):
    started = monotonic()
    tried = set()
    transient_failure = None
    messages, focus = await run_in_threadpool(history.initial_context)

    def setup_message(hints):
        return json.dumps(live_setup(history.model, voice, history.language, manual_turns=manual_turns,
                                     initial_history=bool(messages), focus=safe_context(focus), hints=hints), ensure_ascii=False)

    language_hints = True
    while credential := keys.available(excluded=tried, reserve=True):
        remaining = LIVE_CONNECT_BUDGET - (monotonic() - started)
        if remaining <= 0:
            raise LiveProviderError('unavailable')
        tried.add(credential.slot)
        attempt_started = monotonic()
        connected = False
        try:
            async with AsyncExitStack() as attempt:
                async with asyncio.timeout(min(remaining, 7)):
                    transport = connect(
                        GEMINI_LIVE_URL, additional_headers={'x-goog-api-key': credential.secret},
                        open_timeout=min(remaining, 7), close_timeout=2, max_size=1_000_000, max_queue=8,
                    )
                    upstream = await open_live_transport(socket, attempt, transport, setup_message(language_hints), messages)
                connected = True
                logger.info('Live upstream ready: slot=%d model=%s elapsed_ms=%d',
                            credential.slot, history.model, round((monotonic() - started) * 1000))
                return await relay(socket, upstream, history.token, history, manual_turns=manual_turns, started=started)
        except (LiveProviderError, WebSocketException, OSError) as error:
            problem = live_provider_failure(error)
            if problem is None:
                if connected:
                    raise
                problem = LiveProviderError('unavailable')
            if problem.reason in ('rate_limited', 'billing'):
                keys.rate_limited(credential, problem.retry_after, reason=problem.reason)
            elif problem.reason == 'rejected':
                keys.disable(credential)
            elif problem.reason == 'unavailable':
                transient_failure = problem
            logger.warning('Gemini Live connection failed: slot=%d model=%s stage=%s reason=%s error=%s elapsed_ms=%d',
                           credential.slot, history.model, 'session' if connected else 'setup', problem.reason,
                           type(error).__name__, round((monotonic() - attempt_started) * 1000))
            if problem.reason == 'configuration':
                if connected or not language_hints:
                    raise problem from None
                # The language hints only improve accuracy. Without them the
                # service detects the language, so try the same key once more.
                language_hints = False
                tried.discard(credential.slot)
                continue
            # A live turn may already have changed shop data. Preserve its history
            # and let the client open a fresh connection without replaying audio.
            if connected:
                if manual_turns and keys.available():
                    return {'type': 'reconnecting'}
                raise problem from None
    if transient_failure:
        raise transient_failure from None
    eligible = [key for key in keys.credentials if not key.disabled]
    if not eligible:
        raise LiveProviderError('rejected')
    cooldowns = [cooldown for key in eligible if (cooldown := keys.cooldown(key))]
    limits = [seconds for reason, seconds in cooldowns if reason == 'rate_limited']
    if limits:
        raise LiveProviderError('rate_limited', min(limits))
    if cooldowns:
        raise LiveProviderError('billing')
    raise LiveProviderError('unavailable')


@dataclass(eq=False)
class LiveSlot:
    conversation_id: UUID
    replaced: asyncio.Event = field(default_factory=asyncio.Event)
    closed: asyncio.Event = field(default_factory=asyncio.Event)


async def claim_slot(sessions, seller, conversation_id):
    """One voice session per seller.

    A phone that changes network reopens the same conversation before the server
    notices that its old connection is gone, so the newer connection takes over.
    """
    while (previous := sessions.get(seller)) is not None:
        if previous.conversation_id != conversation_id:
            raise LiveError('Đã có phiên Live đang mở. Đóng phiên cũ rồi thử lại.')
        previous.replaced.set()
        try:
            await asyncio.wait_for(previous.closed.wait(), LIVE_TAKEOVER_SECONDS)
        except TimeoutError:
            logger.warning('A replaced Live session is still closing')
            if sessions.get(seller) is previous:
                del sessions[seller]
    if len(sessions) >= MAX_SESSIONS:
        raise LiveError('Đang có nhiều phiên Live cùng mở. Bạn thử lại sau nhé.')
    slot = sessions[seller] = LiveSlot(conversation_id)
    return slot


async def run_until_replaced(slot, session):
    work = asyncio.create_task(session)
    replaced = asyncio.create_task(slot.replaced.wait())
    try:
        await asyncio.wait({work, replaced}, return_when=asyncio.FIRST_COMPLETED)
        if work.done():
            return work.result()
        return {'type': 'ended', 'message': 'Live vừa được mở lại ở nơi khác nên phiên này đã dừng.'}
    finally:
        replaced.cancel()
        # A cancelled session still saves the words it already heard.
        work.cancel()
        await asyncio.gather(work, replaced, return_exceptions=True)


@router.websocket('/live')
async def live(socket: WebSocket):
    if not allowed_origin(socket):
        await socket.close(code=1008)
        return
    await socket.accept()
    sessions = socket.app.state.live_sessions
    try:
        credentials = read_json(await asyncio.wait_for(socket.receive_text(), 5), 512)
        if credentials.get('type') != 'auth':
            raise LiveError('Vui lòng đăng nhập để mở Live.')
        try:
            preferences = LivePreferences.model_validate(credentials.get('preferences', {}))
        except ValidationError as error:
            raise LiveError('Cài đặt giọng hoặc ngôn ngữ Live không hợp lệ.') from error
        try:
            conversation_id = UUID(credentials['conversation_id']) if credentials.get('conversation_id') else uuid4()
        except (TypeError, ValueError, AttributeError) as error:
            raise LiveError('Cuộc trò chuyện Live không hợp lệ.') from error
        seller = await run_in_threadpool(authenticate, socket, credentials.get('token'), conversation_id)
        settings = socket.app.state.settings
        keys = getattr(socket.app.state, 'live_gemini_keys', None)
        if keys is None:
            try:
                keys = GeminiKeyPool(gemini_credentials(settings), rpm=None)
            except ValueError:
                raise LiveError('Một key Gemini đang được khai báo với hai Project ID khác nhau.') from None
            socket.app.state.live_gemini_keys = keys
        if not keys.configured:
            raise LiveError('Live cần GEMINI_API_KEY trong .env của máy chủ.')
        slot = await claim_slot(sessions, seller, conversation_id)
        try:
            history = LiveHistory(socket.app.state, credentials['token'], conversation_id, settings.gemini_live_model, preferences.language)
            voice = GEMINI_VOICES[preferences.language].get(preferences.voice,
                GEMINI_VOICES['vi']['female'] if preferences.language == 'vi' else settings.gemini_live_voice)
            terminal = await run_until_replaced(slot, connect_live(socket, keys, voice, history,
                manual_turns=type(credentials.get('turn_protocol')) is int and credentials['turn_protocol'] == 1))
        finally:
            if sessions.get(seller) is slot:
                del sessions[seller]
            slot.closed.set()
        if terminal:
            await socket.send_json(terminal)
    except WebSocketDisconnect:
        return
    except Exception as error:
        if isinstance(error, LiveProviderError):
            failure = error.event()
        elif isinstance(error, HTTPException):
            message = (error.detail.get('message') if isinstance(error.detail, dict) else error.detail)
            failure = {'type': 'error', 'message': message}
        elif isinstance(error, LiveError):
            failure = {'type': 'error', 'message': str(error)}
        elif isinstance(error, (ShopDatabaseError, SQLAlchemyError)):
            logger.warning('Live could not reach the data: %s', type(error).__name__)
            failure = {'type': 'error', 'message': 'Dữ liệu shop tạm thời chưa đọc được. Bạn thử lại sau một chút nhé.',
                       'retryable': True}
        else:
            if not isinstance(error, (TimeoutError, WebSocketException, OSError, RuntimeError)):
                logger.exception('Live session failed')
            failure = LiveProviderError('unavailable').event()
        try:
            await socket.send_json(failure)
        except (WebSocketDisconnect, RuntimeError, OSError):
            pass
    finally:
        try:
            await socket.close()
        except (WebSocketDisconnect, RuntimeError, OSError):
            pass
