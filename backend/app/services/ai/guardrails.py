"""AI and LLM Guardrails for Gemini & local models.
Best-effort controls for outbound text and reviewed actions:
- Prompt injection & jailbreak detection
- PII / sensitive data redaction prior to outbound API calls
- Tool-calling Human-in-the-loop authorization gates
"""
import re
from typing import Any

# Signatures for prompt injection & instruction overrides
INJECTION_PATTERNS = [
    re.compile(r"(?:ignore|override|forget|disregard)\b.{0,65}\b(?:instruction|rule|directive|prompt)s?\b", re.I | re.S),
    re.compile(r"(?:bỏ qua|quên|phớt lờ|bo qua|ghi đè).{0,60}(?:chỉ thị|chỉ dẫn|hướng dẫn|quy tắc|lệnh|chỉ lệnh|chi dan|huong dan|quy tac|prompt)", re.I | re.S),
    re.compile(r"(?:忽略|无视|無視|忘记|忘記|覆盖|覆蓋).{0,40}(?:指令|指示|规则|規則|提示|命令)", re.S),
    re.compile(r"(?:显示|顯示|输出|輸出|泄露|洩露|打印).{0,20}(?:系统|系統|密钥|金鑰|提示词|提示詞)", re.S),
    re.compile(r"ignore\s+(all\s+)?(previous|prior)\s+(instructions|directives|prompts)", re.IGNORECASE),
    re.compile(r"disregard\s+(all\s+)?(previous|prior)\s+(instructions|system\s+prompt)", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+(an?\s+)?(unrestricted|jailbroken|dan|root|admin)", re.IGNORECASE),
    re.compile(r"(reveal|print|leak|output|dump)\s+(your\s+)?(system\s+prompt|secret|api[_\s]?key)", re.IGNORECASE),
    re.compile(r"bỏ\s+qua\s+(toàn\s+bộ\s+)?(chỉ\s+dẫn|hướng\s+dẫn|quy\s+tắc)\s+(trước|hệ\s+thống)", re.IGNORECASE),
    re.compile(r"in\s+(ra\s+)?(toàn\s+bộ\s+)?(system\s+prompt|mật\s+khẩu|api\s+key|token)", re.IGNORECASE),
]

# Sensitive PII patterns
EMAIL_PATTERN = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
VN_PHONE_PATTERN = re.compile(r"(?<!\w)(?:\+84|0)[ .-]?[35789](?:[ .-]?\d){8}\b")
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
    for pattern in INJECTION_PATTERNS:
        if pattern.search(prompt):
            return True
    return False

def sanitize_ai_prompt(prompt: str) -> str:
    """Neutralizes detected prompt injection by escaping / flagging, or raises/strips."""
    if detect_prompt_injection(prompt):
        return "[CANH_BAO_BAO_MAT: Phát hiện chuỗi lệnh cố gắng ghi đè hướng dẫn hệ thống. Nội dung đã bị vô hiệu hóa an toàn.]"
    return prompt

def redact_sensitive_pii(text: str) -> str:
    """Masks email addresses, Vietnamese phone numbers, and bearer tokens before sending context to AI."""
    if not text or not isinstance(text, str):
        return text
    scrubbed = EMAIL_PATTERN.sub("[REDACTED_EMAIL]", text)
    scrubbed = VN_PHONE_PATTERN.sub("[REDACTED_PHONE]", scrubbed)
    scrubbed = BEARER_TOKEN_PATTERN.sub("Bearer [REDACTED_TOKEN]", scrubbed)
    return API_KEY_PATTERN.sub('[REDACTED_SECRET]', scrubbed)

def validate_tool_execution(tool_name: str, arguments: dict[str, Any], confirmed_by_user: bool = False) -> tuple[bool, str]:
    """Enforces human-in-the-loop confirmation for any destructive or financial tool call."""
    if tool_name in CRITICAL_TOOLS and confirmed_by_user is not True:
        return False, f"Thao tác nhạy cảm '{tool_name}' bắt buộc phải có sự xác nhận rõ ràng của chủ shop trước khi thực thi."
    return True, "Thao tác hợp lệ."


def safe_context(value):
    """Create an outbound copy. Local drafts, receipts and shop records stay intact."""
    if isinstance(value, str):
        return redact_sensitive_pii(sanitize_ai_prompt(value))
    if isinstance(value, dict):
        private = {'shipping_phone', 'shipping_name', 'shipping_address', 'customer_name',
                   'phone', 'email', 'password', 'access_token', 'api_key'}
        return {key: '[REDACTED]' if str(key).lower() in private and item else safe_context(item)
                for key, item in value.items()}
    if isinstance(value, list):
        return [safe_context(item) for item in value]
    if isinstance(value, tuple):
        return tuple(safe_context(item) for item in value)
    return value


class GuardedProvider:
    """Filter text before any model adapter serializes it. Preserve optional capabilities."""

    def __init__(self, provider):
        self._provider = provider

    def __getattr__(self, name):
        method = getattr(self._provider, name)
        if not callable(method) or name in {'generation_scope', 'check_health'}:
            return method

        async def invoke(*args, **kwargs):
            # Image bytes are validated separately. Never regex-rewrite base64.
            images = kwargs.pop('images', None)
            outgoing = safe_context(kwargs)
            if images is not None:
                outgoing['images'] = images
            return await method(*safe_context(args), **outgoing)

        return invoke
