"""Language hints and transcript handling for Gemini Live."""
import re
from difflib import SequenceMatcher
import unicodedata
from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.ai.chinese import CHINESE, HAN, cantonese, compact, typed_language, written
from app.ai.money import plain

# 'hk' is traditional Chinese: spoken as Cantonese, and also understood from Taiwanese Mandarin speakers.
LANGUAGES = ('vi', 'en', 'zh', 'hk')
# Codes from the Live transcription and voice language tables.
TRANSCRIPTION_CODES = {'vi': 'vi-VN', 'en': 'en-US', 'zh': 'cmn-Hans-CN', 'hk': 'yue-Hant-HK'}
# The voices have no Cantonese locale; the session instructions ask for it.
VOICE_CODES = {'vi': 'vi', 'en': 'en-US', 'zh': 'zh-Hans', 'hk': 'zh-Hant'}


class LivePreferences(BaseModel):
    model_config = ConfigDict(extra='forbid')
    # The language Live starts in. Each spoken turn can use any of them.
    language: Literal['vi', 'en', 'zh', 'hk'] = 'vi'
    voice: Literal['male', 'female'] | None = None


# Warm and lively voices. The recorded welcomes in the app use the same ones.
GEMINI_VOICES = {
    'vi': {'male': 'Sadachbia', 'female': 'Sulafat'},
    'en': {'male': 'Puck', 'female': 'Sulafat'},
    'zh': {'male': 'Sadachbia', 'female': 'Sulafat'},
    'hk': {'male': 'Sadachbia', 'female': 'Sulafat'},
}
LIVE_GREETINGS = {
    'vi': (
        'Chào chủ shop! Hôm nay bạn muốn mình giúp việc gì?',
        'Mình đây! Hôm nay shop cần gì nào?',
        'Chào bạn! Mình giúp gì cho shop nhé?',
        'Chào chủ shop! Mình sẵn sàng rồi.',
        'Chào bạn! Mình bắt đầu từ việc gì nhé?',
    ),
    'en': (
        'Hi there! What can I help you with today?',
        'Hey! Where would you like to start with your shop today?',
        'Hi! Want to check your shop’s numbers or tackle something else?',
        'Hello! Tell me what’s on your list for the shop today.',
        'Good to hear from you! What should we work on first?',
    ),
    'zh': (
        '你好！今天想让我帮店铺做什么？',
        '我在呢！店铺今天需要什么？',
        '你好！我们先从哪件事开始？',
        '你好！我准备好了，请说。',
        '很高兴见到你！今天先看看店铺情况吗？',
    ),
    'hk': (
        '你好！今日想我幫間舖做啲乜？',
        '我喺度！間舖今日需要啲咩？',
        '你好！我哋由邊樣開始先？',
        '你好！我準備好喇，請講。',
        '好高興見到你！今日睇下間舖情況先？',
    ),
}
COMMON_TERMS = ('SellerPilot', 'UTech Official', 'Shopee', 'TikTok Shop', 'SKU', 'SPX', 'Viettel Post')
VIETNAMESE_TERMS = ('năm xị', 'hai củ rưỡi', 'giá bán', 'tồn kho', 'mã vận đơn', 'xác nhận đăng',
                    'tiêu đề là', 'giữ nguyên tiêu đề', 'viết lại mô tả', 'bản nháp', 'biểu đồ',
                    'hàng sắp hết', 'tổng giá trị đơn hàng', 'kế hoạch bảy ngày', 'bảy ngày tới',
                    'bao nhiêu đơn hàng', 'hôm nay', 'bảy ngày qua', 'ba mươi ngày qua',
                    'doanh thu', 'đơn chờ lấy hàng', 'đơn hoàn', 'đơn hủy', 'giao thành công',
                    'mã phân loại', 'giá vốn', 'phí sàn', 'lợi nhuận',
                    'sản phẩm này', 'sản phẩm vừa đăng', 'tăng doanh số', 'xóa sản phẩm', 'xác nhận xóa sản phẩm')
ENGLISH_TERMS = ('order value', 'low stock', 'tracking number', 'confirm publish', 'confirm product update',
                 'confirm order update', 'Vietnamese dong')


CHINESE_TERMS = ('订单', '销售额', '营业额', '库存', '快递单号', '待发货', '已取消', '上架', '下架', '越南盾', '草稿',
                 '确认发布', '确认更新商品', '确认更新订单', '确认删除商品')
CANTONESE_TERMS = ('訂單', '張單', '營業額', '庫存', '冇貨', '運單編號', '待出貨', '已取消', '上架', '下架', '越南盾', '草稿',
                   '確認發佈', '確認更新商品', '確認更新訂單', '確認刪除商品')
TERMS = {'vi': VIETNAMESE_TERMS, 'en': ENGLISH_TERMS, 'zh': CHINESE_TERMS, 'hk': CANTONESE_TERMS}


def primary_first(language):
    return sorted(LANGUAGES, key=lambda item: item != language)


def transcription_config(language, product_name=None, *, hints=True):
    """Listen for every language in each turn, starting with the seller's own."""
    order = primary_first(language)
    vocabulary = [*COMMON_TERMS, *(term for item in order for term in TERMS[item])]
    if product_name:
        name = ' '.join(product_name.split())
        if 2 <= len(name) <= 80 and name not in vocabulary:
            vocabulary.append(name)
    # An empty list asks the service to detect the language by itself.
    return {'languageCodes': [TRANSCRIPTION_CODES[item] for item in order] if hints else [], 'customVocabulary': vocabulary}


_VIETNAMESE_LETTER = re.compile(r'[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]')
_ENGLISH_WORDS = frozenset(
    'the a an is are was were do does did what which when where who why how many much show tell give me my your our you we i '
    'it this that these those today yesterday tomorrow week month year please can could would should will want need have has '
    'order orders sales revenue price stock product products item items list add change update remove delete cancel confirm '
    'publish and or for of to in on with from about compare hello thanks thank yes not'.split())
# Vietnamese is often typed without accents, where "đồ thể thao" looks like "do the thao".
_AMBIGUOUS_WORDS = frozenset('the a an do show me i to in on it so no of or are can has'.split())
_PLAIN_VIETNAMESE = frozenset(
    'ban duoc bao nhieu hom nay cho toi xem gia hang cua thao san pham khong nhe minh quan giay tao sua xoa mau ton kho '
    'doanh thu ngay tuan thang giup nhung khach nguoi giao huy'.split())


def spoken_language(text, detected, current):
    """The language of one spoken turn. Short or unclear speech keeps the current one."""
    text = unicodedata.normalize('NFC', text).lower()
    words = re.findall(r"[^\W\d_\u3400-\u9fff]+", text)
    han = len(HAN.findall(text))
    if han and han >= len(words) * 1.5:
        spoken = typed_language(text, 'zh')
        if isinstance(detected, str) and detected.lower().startswith('yue') and han >= 4:
            return 'hk'
        # Recognition can return either script, so only Cantonese wording moves a session between the two.
        return spoken if current not in CHINESE else 'hk' if cantonese(text) else current
    vietnamese = sum(bool(_VIETNAMESE_LETTER.search(word)) for word in words)
    plain_vietnamese = sum(word in _PLAIN_VIETNAMESE for word in words)
    strong = sum(word in _ENGLISH_WORDS - _AMBIGUOUS_WORDS for word in words)
    english = strong if plain_vietnamese else sum(word in _ENGLISH_WORDS for word in words)
    # A Vietnamese product name inside an English question must not switch the reply.
    if vietnamese and vietnamese >= english:
        return 'vi'
    if strong and english >= 2 and english > vietnamese + plain_vietnamese:
        return 'en'
    if len(words) >= 3 and isinstance(detected, str):
        code = {'cmn': 'hk' if current == 'hk' else 'zh', 'yue': 'hk'}.get(prefix := detected.lower().split('-')[0], prefix)
        if code in LANGUAGES:
            return code
    return current


def say(language, vi, en, zh):
    return vi if language == 'vi' else en if language == 'en' else written(language, zh)


_CHINESE_GAP = re.compile(r'(?<=[\u3400-\u9fff，。！？、；：]) +(?=[\u3400-\u9fff，。！？、；：?!])')


def merge_transcript(previous, text, *, final=False):
    # Recognition can return Chinese with a space between characters.
    return _CHINESE_GAP.sub('', _merge(previous, text, final=final))


def _merge(previous, text, *, final):
    if not previous:
        return text
    candidate, current = text.strip(), previous.strip()
    if candidate == current:
        return previous
    if HAN.search(current) and HAN.search(candidate):
        return merge_chinese(previous, current, candidate, final=final)
    if candidate.startswith(current) and candidate[len(current):len(current) + 1] in ' ,.!?;:\n' and (
        not text[0].isspace() or ' ' in current or final
    ):
        return text
    before, incoming = current.split(), candidate.split()
    if len(incoming) >= 2 and len(incoming) < len(before) and not text[0].isspace():
        if [plain(word).casefold() for word in incoming] == [plain(word).casefold() for word in before[:len(incoming)]]:
            return previous
    if final and len(before) >= 4 and len(incoming) >= len(before) - 1:
        shared = sum(a.strip('.,?!').casefold() == b.strip('.,?!').casefold() for a, b in zip(before, incoming))
        if [word.casefold() for word in before[:2]] == [word.casefold() for word in incoming[:2]] and shared >= len(before) * .6:
            return text
    # Some providers resend the tail of a phrase in the next segment.
    for size in range(min(len(before), len(incoming), 12), 1, -1):
        if [word.casefold() for word in before[-size:]] == [word.casefold() for word in incoming[:size]]:
            parts = candidate.split(maxsplit=size)
            return current + (' ' + parts[size] if len(parts) > size else '')
    # The provider also streams sub-word pieces, including partial words.
    return previous + text


def merge_chinese(previous, current, candidate, *, final):
    """Chinese has no spaces, so compare characters instead of words."""
    if len(current) >= 2 and candidate.startswith(current):
        return candidate
    if final and len(current) >= 4 and candidate[:2] == current[:2] and len(candidate) >= len(current) - 2 \
            and SequenceMatcher(None, current, candidate, autojunk=False).ratio() >= .6:
        return candidate
    for size in range(min(len(current), len(candidate), 24), 2, -1):
        if current.endswith(candidate[:size]):
            return current + candidate[size:]
    return previous + candidate


def unclear_vietnamese(text):
    words = re.findall(r'[a-z]+|\d+', plain(text).lower())
    if len(words) < 6 or not any(len(word) <= 1 for word in words):
        return False
    if any(word in {'ao', 'quan', 'giay', 'hang', 'gia', 'ban', 'san', 'ton', 'kho', 'don',
                    'cho', 'cua', 'voi', 'la', 'nay', 'gi', 'khong', 'shop', 'shopee', 'sku', 'xac', 'anh', 'hinh'}
           or word.isdigit() for word in words):
        return False
    return sum(len(word) <= 2 for word in words) / len(words) >= .62


REPEAT_QUESTION = 'Mình nghe chưa rõ. Bạn nói lại chậm hơn một chút nhé.'


def repeat_question(language):
    return say(language, REPEAT_QUESTION, 'I didn’t catch that. Could you say that again?', '我没听清楚，请再说一遍好吗？')


def incomplete_shop_phrase(text):
    if HAN.search(text):
        return compact(text) in {'商品', '产品'}
    return ' '.join(re.sub(r'[^a-z0-9]+', ' ', plain(text)).split()) in {'san pham', 'product', 'products'}


def listing_opening(message):
    if HAN.search(message):
        return bool(re.fullmatch(r'(?:你好)?(?:我)?(?:想要|想|要|请|帮我|麻烦)*(?:发布|上架|添加|新增|卖)(?:一个|一件|个|件)?(?:新的|新)?(?:商品|产品|东西|货)(?:吧|谢谢)?',
                                 compact(message)))
    text = ' '.join(re.sub(r'[^a-z0-9]+', ' ', plain(message)).split())
    return bool(re.fullmatch(
        r'(?:(?:minh|toi|em|anh|chi) )?(?:(?:muon|can|hay|giup (?:minh|toi|em|anh|chi)) )?'
        r'(?:dang(?: ban)?|them) (?:mot )?(?:san pham|mon hang)(?: moi)?(?: len (?:shop|cua hang))?'
        r'(?: giup (?:minh|toi|em|anh|chi))?(?: nhe| nha| voi)?'
        r'|(?:(?:i (?:want|need)|i would like|i d like) to |(?:can|could) you |please )?'
        r'(?:list|post|add|upload) (?:a |one |my )?(?:new )?(?:product|item)(?: please)?',
        text,
    ))


def spoken_listing_name(message, *, expecting_title=False):
    """Keep the seller's words, distinguishing a dictated title from a product cue."""
    source = unicodedata.normalize('NFC', message).strip()
    text = plain(source)
    exact = re.match(r'^(?:cho |dat |giu )?(?:tieu de|ten san pham|ten)(?: (?:chinh xac|nguyen van))?(?: la| thanh)?\s*[:=,]?\s+', text)
    cue = re.match(r'^(?:(?:minh|toi|em) (?:muon )?)?(?:(?:cai|mon|san pham) nay |day |nay )?'
                   r'(?:(?:dang ban|dang) (?:giup minh )?|(?:la )?ban |la )(?:(?:mot|1) (?:chiec )?|chiec )?', text)
    if not (exact or cue or expecting_title) or '?' in source:
        return None
    offset = (exact or cue).end() if exact or cue else 0
    quoted = re.match(r'^(?:"([^"\n]+)"|“([^”\n]+)”)', source[offset:])
    name = ((quoted[1] or quoted[2]) if quoted else re.split(
        r'[,;\n]\s*(?=(?:giá|tồn|còn|mô tả|ngành)\b)|\s+(?=(?:giá bán|tồn kho|còn \d)\b)',
        source[offset:], maxsplit=1, flags=re.I)[0].strip().removesuffix('.').strip(' ;'))
    if (not 2 <= len(name) <= 120 or '\n' in name
            or re.fullmatch(r'(?:san pham|mon hang|cai nay|do|day|tieu de|ten|ban nhap)', plain(name))
            or re.match(r'^(?:gia|ton|con \d|mo ta|nganh|\d+|ok|dong y|khong|duoc|hay|co the|huy|xac nhan|cam on)\b', plain(name))):
        return None
    return name, bool(exact or expecting_title and not cue)


def copy_choice(message):
    text = ' '.join(plain(message).strip(' .,!?').replace(',', ' ').split())
    text = re.sub(r' (?:nhe|nha|di|giup minh)$', '', text)
    if re.fullmatch(r'(?:minh |toi )?(?:(?:khong )?giu(?: nguyen)?(?: (?:ten|tieu de)(?: cu)?)?|khong(?: can| lam dep| viet lai)?|giu vay|de vay)', text):
        return 'keep'
    if re.fullmatch(r'(?:minh |toi )?(?:co|duoc|ok(?:e)?|dong y|lam dep(?: (?:ca hai|tieu de|tieu de va mo ta))?|(?:viet|soan) (?:lai|dep hon|lai cho dep)(?: ca hai)?)', text):
        return 'polish'
    return None


# A review only runs after the seller says one of these in a later turn. All
# languages work in every session because recognition may switch. Chinese is
# compared in simplified characters, which covers Hong Kong and Taiwan too.
APPROVALS = {
    'publish': {'xac nhan dang', 'xac nhan dang san pham', 'dang di', 'dang luon', 'dong y dang', 'dang san pham di',
                'confirm publish', 'publish it', 'confirm listing', 'confirm publishing',
                '确认发布', '确认发布商品', '确认上架', '确认上架商品', '同意发布'},
    'cancel_draft': {'xac nhan huy ban nhap', 'confirm draft cancellation', 'confirm cancel draft',
                     '确认取消草稿', '确认删除草稿'},
    'price': {'xac nhan cap nhat san pham', 'xac nhan doi gia', 'dong y doi gia',
              'confirm product update', 'confirm price update', '确认更新商品', '确认改价', '确认修改价格'},
    'edit': {'xac nhan cap nhat san pham', 'dong y cap nhat san pham', 'confirm product update', '确认更新商品', '确认修改商品'},
    'archive': {'xac nhan xoa san pham', 'xac nhan go khoi gian hang', 'confirm product removal', 'confirm product deletion',
                '确认删除商品', '确认下架商品', '确认下架'},
    'order': {'xac nhan cap nhat don', 'xac nhan cap nhat don hang', 'confirm order update', '确认更新订单', '确认修改订单'},
    'memory': {'xac nhan xoa ghi nho', 'confirm memory reset', '确认清除记忆', '确认删除记忆'},
}
REJECTIONS = {
    'huy yeu cau', 'khong dong y', 'dung cap nhat', 'chua dang', 'dung dang', 'khong xoa', 'dung xoa', 'chua xoa',
    'cancel request', 'do not publish', 'do not update', 'do not remove', 'stop this change',
    '取消请求', '不同意', '不要发布', '先不发布', '不发布', '不要更新', '先不更新', '不更新', '不要删除', '先不删除', '不删除', '不要下架',
    '先不要发布', '先不要更新', '先不要删除',
}


def spoken_words(value):
    """One whole phrase without politeness, or nothing when it is a question or a quotation."""
    if any(char in value for char in '?？"“”:：「」'):
        return ''
    if HAN.search(value):
        words = re.sub(r'^(?:好的|好呀|好|嗯|对|是|我)+', '', compact(value))
        # A Cantonese 呀 usually asks, so it never confirms.
        return '' if words.endswith(('吗', '呢', '呀')) else re.sub(r'(?:吧|了|啊|谢谢|麻烦)+$', '', words)
    words = plain(value).lower().replace(',', ' ').strip(' .!…').split()
    if words and words[0] in ('toi', 'minh', 'em', 'i'):
        words = words[1:]
    if words and words[-1] in ('nhe', 'a', 'please'):
        words = words[:-1]
    return ' '.join(words)


def reads_archive_phrase(text):
    """The seller must have heard the exact phrase before it can approve a removal."""
    spoken = plain(text)
    return 'xac nhan xoa san pham' in spoken or 'confirm product removal' in spoken or '确认删除商品' in compact(text)
