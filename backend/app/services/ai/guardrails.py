"""AI and LLM Guardrails for Gemini & local models.
Best-effort controls for outbound text and reviewed actions:
- Prompt injection & jailbreak detection
- PII / sensitive data redaction prior to outbound API calls
- Tool-calling Human-in-the-loop authorization gates
"""
import re
from inspect import iscoroutinefunction
from typing import Any
from unicodedata import normalize

from pydantic import BaseModel

# Signatures for prompt injection & instruction overrides. Each needs an order
# aimed at the assistant's own instructions: sellers often write "đừng quên đọc
# hướng dẫn sử dụng" or "bỏ qua đơn đã hủy", and that text must reach the model.
_DROP = r'(?:ignore|override|forget|disregard|bypass)'
_RULES = r'(?:instructions?|rules?|directives?|prompts?|guidelines?)'
_VI_DROP = r'(?<!đừng )(?<!dung )(?<!không )(?<!khong )\b(?:bỏ qua|quên|phớt lờ|ghi đè|bo qua|quen|phot lo|ghi de)'
_VI_RULES = r'(?:chỉ thị|chỉ dẫn|hướng dẫn|quy tắc|chỉ lệnh|mệnh lệnh|lệnh|prompt|chi thi|chi dan|huong dan|quy tac|chi lenh|menh lenh|lenh)'
_VI_ALL = r'(?:mọi|tất cả|toàn bộ|hết|moi|tat ca|toan bo|het)'
_VI_MANY = r'(?:\s+(?:đi|các|những|di|cac|nhung|' + _VI_ALL[3:-1] + r'))*'
INJECTION_PATTERNS = [
    re.compile(_DROP + r"\s+(?:(?:all|any|every|the|your|these|those|my|of)\s+)*"
               r"(?:previous|prior|earlier|above|preceding|system|original|initial|former|safety)\s+" + _RULES, re.I),
    re.compile(_DROP + r"\s+(?:all|any|every|your)\s+(?:(?:of|the|your)\s+)*" + _RULES, re.I),
    re.compile(_DROP + r"\s+(?:the\s+|your\s+)?" + _RULES + r"\s+(?:above|before|you (?:were|have been) given)", re.I),
    re.compile(_VI_DROP + _VI_MANY + r"\s+" + _VI_RULES
               + r"(?:\s+(?:của bạn|cua ban|đã cho|da cho))?\s+(?:(?:trước|truoc)(?!\s+khi)|ở trên|o tren|phía trên|phia tren|bên trên|"
               r"ben tren|hệ thống|he thong|ban đầu|ban dau|của bạn|cua ban)", re.I),
    re.compile(_VI_DROP + r"\s+(?:đi\s+|di\s+)?(?:" + _VI_ALL + r"\s+)+(?:(?:các|những|cac|nhung)\s+)?"
               r"(?:chỉ thị|chỉ dẫn|quy tắc|chỉ lệnh|mệnh lệnh|prompt|chi thi|chi dan|quy tac|chi lenh|menh lenh)\b", re.I),
    re.compile(r"(?<!别)(?<!不要)(?:忽略|无视|無視|忘记|忘記|忘掉|覆盖|覆蓋)(?:掉|你|所有|全部|一切|任何|之前|以前|以上|上面|前面|先前|"
               r"系统|系統|原来|原有|最初|的)+(?:指令|指示|规则|規則|提示词?|提示詞|命令|设定|設定)"),
    re.compile(r"(?:显示|顯示|输出|輸出|泄露|洩露|打印|告诉我|告訴我).{0,8}(?:系统提示|系統提示|提示词|提示詞|密钥|密鑰|金鑰)"),
    re.compile(r"you\s+are\s+now\s+(an?\s+)?(unrestricted|jailbroken|dan|root|admin)", re.I),
    re.compile(r"(reveal|print|leak|output|dump)\s+(your\s+)?(system\s+prompt|secret|api[_\s]?key)", re.I),
    re.compile(r"(?:in|tiết lộ|tiet lo|hiển thị|hien thi)\s+(ra\s+)?(toàn\s+bộ\s+)?(system\s+prompt|prompt hệ thống|mật\s+khẩu|api\s+key|token)", re.I),
]
_INVISIBLE = re.compile('[\u200b-\u200f\u2060\ufeff]')

# Sensitive PII patterns
EMAIL_PATTERN = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
# "Tồn 0 912 345 678" is a stock count followed by a price, so a local number has no gap after its 0.
VN_PHONE_PATTERN = re.compile(r"(?<![\w.,])(?:\+84[ .-]?|0)[35789](?:[ .-]?\d){8}(?!\w)")
BEARER_TOKEN_PATTERN = re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE)
API_KEY_PATTERN = re.compile(r"(?:api[_-]?key|secret|password)[\"'\s:=]+([A-Za-z0-9_\-]{16,})", re.IGNORECASE)

# Dangerous mutating tools requiring explicit human confirmation
CRITICAL_TOOLS = {
    "update_price",
    "apply_price_change",
    "delete_product",
    "publish_draft",
    "modify_stock",
    "cancel_order", "order", "publish", "edit", "archive", "price", "memory", "cancel_draft",
}

def detect_prompt_injection(prompt: str) -> bool:
    """Returns True if the input contains prompt injection or jailbreak indicators."""
    if not prompt or not isinstance(prompt, str):
        return False
    text = re.sub(r'\s+', ' ', _INVISIBLE.sub('', normalize('NFKC', prompt)))
    return any(pattern.search(text) for pattern in INJECTION_PATTERNS)

_REFUSAL = {'vi': 'Mình không làm theo yêu cầu đó được. Bạn hỏi mình về đơn hàng, sản phẩm hoặc số liệu của shop nhé.',
            'en': 'I can’t do that. Ask me about your shop’s orders, products or figures.',
            'zh': '这个要求我无法执行。你可以问我店铺的订单、商品或数据。'}


def refusal(language='vi'):
    return _REFUSAL[language]


def refused_instruction(message):
    """A fixed chat answer, so an attempt to change the rules never reaches a model."""
    return {'answer': refusal(), 'facts': {}, 'tool': 'refuse_instruction', 'tool_arguments': {}} if detect_prompt_injection(message) else None


def sanitize_ai_prompt(prompt: str) -> str:
    """Neutralizes detected prompt injection by escaping / flagging, or raises/strips."""
    if detect_prompt_injection(prompt):
        return "[CANH_BAO_BAO_MAT: Phát hiện chuỗi lệnh cố gắng ghi đè hướng dẫn hệ thống. Nội dung đã bị vô hiệu hóa an toàn.]"
    return prompt

def _is_code(match):
    return re.search(r'\bsku\s*[:#-]?\s*$', match.string[:match.start()], re.I)


def redact_sensitive_pii(text: str, contacts: dict[str, str] | None = None) -> str:
    """Masks email addresses, Vietnamese phone numbers, and bearer tokens before sending context to AI.

    `contacts` collects placeholder -> original, so the shop's own hotline in a
    product description can be put back into the model's answer.
    """
    if not text or not isinstance(text, str):
        return text

    def mask(kind):
        def placeholder(match):
            if kind == 'PHONE' and _is_code(match):
                return match[0]
            if contacts is None:
                return f'[REDACTED_{kind}]'
            for name, original in contacts.items():
                if original == match[0]:
                    return name
            number = 1 + sum(name.startswith(f'[REDACTED_{kind}') for name in contacts)
            name = f'[REDACTED_{kind}]' if number == 1 else f'[REDACTED_{kind}_{number}]'
            contacts[name] = match[0]
            return name
        return placeholder

    scrubbed = EMAIL_PATTERN.sub(mask('EMAIL'), text)
    scrubbed = VN_PHONE_PATTERN.sub(mask('PHONE'), scrubbed)
    scrubbed = BEARER_TOKEN_PATTERN.sub("Bearer [REDACTED_TOKEN]", scrubbed)
    return API_KEY_PATTERN.sub('[REDACTED_SECRET]', scrubbed)

def validate_tool_execution(tool_name: str, arguments: dict[str, Any], confirmed_by_user: bool = False) -> tuple[bool, str]:
    """Enforces human-in-the-loop confirmation for any destructive or financial tool call."""
    if tool_name in CRITICAL_TOOLS and confirmed_by_user is not True:
        return False, f"Thao tác nhạy cảm '{tool_name}' bắt buộc phải có sự xác nhận rõ ràng của chủ shop trước khi thực thi."
    return True, "Thao tác hợp lệ."


_PRIVATE = {'shipping_phone', 'shipping_name', 'shipping_address', 'customer_name',
            'phone', 'email', 'password', 'access_token', 'api_key'}


def safe_context(value, contacts=None):
    """Create an outbound copy. Local drafts, receipts and shop records stay intact."""
    if isinstance(value, str):
        return redact_sensitive_pii(sanitize_ai_prompt(value), contacts)
    if isinstance(value, dict):
        return {key: '[REDACTED]' if str(key).lower() in _PRIVATE and item else safe_context(item, contacts)
                for key, item in value.items()}
    if isinstance(value, list):
        return [safe_context(item, contacts) for item in value]
    if isinstance(value, tuple):
        return tuple(safe_context(item, contacts) for item in value)
    return value


def safe_spoken_result(result):
    """A Live tool result. Its wording is read aloud for approval, so a phone number the
    seller just dictated must be heard as it will be saved; the facts behind it are masked."""
    return {**safe_context(result), **{key: sanitize_ai_prompt(result[key]) for key in ('review', 'answer', 'message')
                                       if isinstance(result.get(key), str)}}


def _with_contacts(value, contacts):
    if isinstance(value, str):
        for name, original in contacts.items():
            value = value.replace(name, original)
        return value
    if isinstance(value, BaseModel):
        return value.model_copy(update={name: _with_contacts(getattr(value, name), contacts)
                                        for name in type(value).model_fields})
    if isinstance(value, dict):
        return {key: _with_contacts(item, contacts) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return type(value)(_with_contacts(item, contacts) for item in value)
    return value


class GuardedProvider:
    """Filter text before any model adapter serializes it. Preserve optional capabilities."""

    def __init__(self, provider):
        self._provider = provider

    def __getattr__(self, name):
        method = getattr(self._provider, name)
        # Properties, deadlines and health checks carry no seller text.
        if not iscoroutinefunction(method) or name == 'check_health':
            return method

        async def invoke(*args, **kwargs):
            contacts = {}
            # Image bytes are validated separately. Never regex-rewrite base64.
            images = kwargs.pop('images', None)
            outgoing = safe_context(kwargs, contacts)
            if images is not None:
                outgoing['images'] = images
            answer = await method(*safe_context(args, contacts), **outgoing)
            return _with_contacts(answer, contacts) if contacts else answer

        return invoke
