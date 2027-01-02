import re
import unicodedata
from collections.abc import Callable
from contextvars import ContextVar
from datetime import date, timedelta

from app.ai.contracts import ParsedCommand
from app.ai.money import money_mentions, affirmed_quote, plain
from app.ai.catalog_query import catalog_lookup
from app.ai.quick_reads import normalize_reporting_day_words, quick_read, read_text, sales_period, sales_text


CHANGE_PRICE_PHRASES = (
    "đổi giá", "doi gia", "cập nhật giá", "cap nhat gia", "sửa giá", "sua gia",
    "điều chỉnh giá", "dieu chinh gia", "set giá", "set gia",
    "giảm giá sku", "giam gia sku", "hạ giá", "ha gia", "tăng giá", "tang gia",
)
LOW_STOCK_PHRASES = (
    "sắp hết", "sap het", "tồn thấp", "ton thap", "gần hết", "gan het",
    "low stock", "hết hàng", "het hang",
)
INVENTORY_PHRASES = (
    "tồn kho", "ton kho", "còn bao nhiêu", "con bao nhieu", "kiểm tra sku",
    "kiem tra sku", "tra sku", "giá sku", "gia sku",
)
SUMMARY_PHRASES = (
    "doanh thu", "bao nhiêu đơn", "bao nhieu don", "đơn chờ", "don cho",
    "tình hình shop", "tinh hinh shop", "tổng quan shop", "tong quan shop",
    "đơn hàng", "don hang", "doanh số", "doanh so", "giá trị đơn", "gia tri don",
)

EXPLICIT_SKU_RE = re.compile(r"\bsku\s*[:#-]?\s*([a-z0-9][a-z0-9._-]{1,99})\b", re.IGNORECASE)
SHORT_SKU_RE = re.compile(r"\b([a-z]{1,12}[-_]?\d{2,})\b", re.IGNORECASE)
# Unaccented typing turns "SKU nào" into "sku nao"; these words are never codes.
_NOT_SKU = frozenset(('nao', 'nay', 'do', 'trong', 'theo', 'cho', 'hay', 'hot', 'cua', 'la', 'khong', 'con', 'dang',
                      'sap', 'het', 'gan', 'ban', 'gi', 'co', 'va', 'voi', 'nhe', 'thi', 'kia', 'moi', 'can', 'tot', 'kho'))
LONG_NUMERIC_SKU_RE = re.compile(r"\b(\d{8,30})\b")
# "MUG-STONE" and "SP-000001-97EB" look like ordinary words or a shorter code,
# so they only count once the shop is known to sell them.
JOINED_CODE_RE = re.compile(r"(?<![\w.-])[a-z0-9]+(?:[-_.][a-z0-9]+)+(?![\w-])", re.IGNORECASE)
_shop_codes: ContextVar[frozenset[str]] = ContextVar('shop_codes', default=frozenset())


def note_shop_codes(message: str, sold: Callable[[str], bool]) -> None:
    """Remember which codes in this request belong to the seller's own products."""
    found = {match.group().lower() for match in JOINED_CODE_RE.finditer(unicodedata.normalize('NFKC', message))}
    _shop_codes.set(frozenset(code for code in sorted(found)[:10] if sold(code)))


def normalize_text(message: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", message).strip().lower().split())


def reporting_days(message: str) -> int | None:
    text = normalize_reporting_day_words(plain(normalize_text(message)))
    # A plan's future horizon is not the period whose sales are being read.
    explicit = re.search(r'\b(\d{1,2})\s+ngay\s+(?:qua|gan day|vua roi)\b', text)
    if explicit and 1 <= int(explicit.group(1)) <= 30:
        return int(explicit.group(1))
    if 'hom nay' in text:
        return 1
    if any(word in text for word in ('tuan qua', 'tuan vua roi')):
        return 7
    if 'thang qua' in text:
        return 30
    return None


def parse_fallback(message: str, *, today: date) -> ParsedCommand:
    direct_read = quick_read(message, today=today)
    if direct_read is not None:
        return direct_read
    text = normalize_text(message)
    sku = extract_sku(text)
    if re.search(r'\b(?:không|khong|đừng|dung|chưa|chua)(?:\s+(?:cần|can|muốn|muon))?\s+(?:đổi|doi|sửa|sua|cập nhật|cap nhat)\s+giá', text):
        return ParsedCommand(intent='unknown')

    # A pricing question is read-only, even when it mentions reducing a price.
    if ('%' in text and any(phrase in text for phrase in CHANGE_PRICE_PHRASES)) or any(phrase in text for phrase in (
        'giá vốn', 'gia von', 'giá nhập', 'gia nhap', 'lợi nhuận', 'loi nhuan',
        'tiền lời', 'tien loi', 'lời bao nhiêu', 'loi bao nhieu', 'lãi',
        'hòa vốn', 'hoa von', 'biên lời', 'bien loi', 'biên lợi', 'bien loi',
        'phí sàn', 'phi san', 'chi phí', 'chi phi', 'định giá', 'dinh gia',
        'chưa biết giá', 'chua biet gia', 'không biết giá', 'khong biet gia',
        'chiến lược', 'chien luoc', 'tăng doanh thu', 'tang doanh thu',
        'giữ khách', 'giu khach', 'khách mục tiêu', 'khach muc tieu',
    )) or re.search(r'\b(?:(?:con|co|tinh|muc|phan|tien|bao nhieu) (?:loi|lai)'
                    r'|(?:loi|lai) (?:con |duoc )?(?:bao nhieu|nhieu|nhiu|may|khong))\b', plain(text)) or re.search(
        r'(?:có nên|co nen|nên|nen).{0,45}(?:giá|gia|bán|ban|giảm|giam|tăng|tang)', text
    ):
        return ParsedCommand(intent='sales_advice', sku=sku, days=reporting_days(message))

    if any(phrase in text for phrase in CHANGE_PRICE_PHRASES):
        return ParsedCommand(
            intent="change_price",
            sku=sku,
            new_price_vnd=new_price(text, sku=sku),
        )

    if any(phrase in text for phrase in ("nên làm gì", "nen lam gi", "tư vấn", "tu van", "viết mô tả", "viet mo ta", "viết bài", "lên kế hoạch", "lập kế hoạch", "lap ke hoach", "kế hoạch hành động", "lên plan", "len plan", "lập plan", "lap plan", "tiktok", "tik tok", "quay video", "lam video", "làm video", "kịch bản", "kich ban", "cải thiện", "ưu tiên", "uu tien", "phân tích", "phan tich", "bán chạy", "ban chay", "xếp hạng sản phẩm", "xep hang san pham")):
        return ParsedCommand(intent="sales_advice", sku=sku, days=reporting_days(message))

    lookup = catalog_lookup(message)
    if lookup and not sku:
        return ParsedCommand(intent='product_search', **lookup)
    search = re.search(r"(?:tìm kiếm|tim kiem|tìm|tim)(?:\s+sản phẩm|\s+san pham)?\s+(.+)", text)
    if (search and not sku and not any(phrase in text for phrase in LOW_STOCK_PHRASES)
            and not money_mentions(search.group(1), include_bare=False)):
        return ParsedCommand(intent="product_search", query=search.group(1).strip("?.! ")[:200])

    if any(phrase in text for phrase in LOW_STOCK_PHRASES):
        return ParsedCommand(
            intent="inventory_query",
            inventory_scope="low_stock",
            low_stock_threshold=extract_threshold(text),
        )

    if (sku and "sku" in text) or any(phrase in text for phrase in INVENTORY_PHRASES):
        return ParsedCommand(
            intent="inventory_query",
            sku=sku,
            inventory_scope="single_sku" if sku else "overview",
        )

    if any(phrase in text for phrase in SUMMARY_PHRASES):
        return ParsedCommand(intent='shop_summary', **sales_period(sales_text(read_text(message)), today=today))

    return ParsedCommand(intent="unknown")


def extract_sku(text: str) -> str | None:
    if codes := _shop_codes.get():
        for match in JOINED_CODE_RE.finditer(text):
            if match.group().lower() in codes:
                return match.group().upper()
    for pattern in (EXPLICIT_SKU_RE, SHORT_SKU_RE, LONG_NUMERIC_SKU_RE):
        for match in pattern.finditer(text):
            if match.group(1).lower() not in _NOT_SKU:
                return match.group(1).upper()
    return None


def price_change(text: str, *, sku: str | None) -> tuple[int | None, int | None]:
    """(new price, difference). "tăng thêm 20k" moves the price; it never sets it to 20k."""
    if sku:
        text = re.sub(re.escape(sku), ' ', text, flags=re.IGNORECASE)
    mentions = [item for item in money_mentions(text) if affirmed_quote(item.text, text)]
    explicit = [item for item in mentions if item.explicit] or mentions
    if len(explicit) == 1:
        before = ' '.join(plain(text[:explicit[0].start]).split())
        step = re.search(r'\b(them|cong|bot|tru|di)(?: (?:khoang|tam))?$', before)
        verb = re.search(r'\b(tang|giam|ha|nang)\b', before)
        lowers = verb and verb[1] in ('giam', 'ha')
        if step and (step[1] != 'di' or lowers):
            if explicit[0].value is None:
                return None, None
            return None, -explicit[0].value if step[1] in ('bot', 'tru', 'di') or lowers else explicit[0].value
        if verb and not re.search(r'(?:\b(?:thanh|xuong|len|con|la|toi|den|ve|muc)|[:=])$', before):
            return None, None  # "giảm giá SKU A 20k" reads both ways, so the seller is asked.
    return extract_price(text, sku=None), None


def new_price(text: str, *, sku: str | None) -> int | None:
    return price_change(text, sku=sku)[0]


def extract_price(text: str, *, sku: str | None) -> int | None:
    if sku:
        text = re.sub(re.escape(sku), "", text, flags=re.IGNORECASE)
    mentions = [item for item in money_mentions(text) if affirmed_quote(item.text, text)]
    explicit = [item for item in mentions if item.explicit]
    candidates = explicit or mentions
    if len(candidates) == 1:
        return candidates[0].value
    # "từ 1 triệu xuống 5 xị" has an explicit destination. Otherwise multiple
    # prices are ambiguous; never silently choose stock or the last random number.
    destinations = [item for item in candidates if re.search(
        r'(?:thành|thanh|xuống|xuong|lên|len|còn|con)\s*$', text[max(0, item.start - 20):item.start])]
    return destinations[0].value if len(destinations) == 1 else None


def extract_day(text: str, *, today: date) -> date:
    iso_match = re.search(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", text)
    if iso_match:
        try:
            return date(*(int(part) for part in iso_match.groups()))
        except ValueError:
            pass

    local_match = re.search(r"\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b", text)
    if local_match:
        day, month, year = (int(part) for part in local_match.groups())
        try:
            return date(year, month, day)
        except ValueError:
            pass

    if "hôm qua" in text or "hom qua" in text:
        return today - timedelta(days=1)
    return today


def extract_threshold(text: str) -> int:
    text = plain(text).lower()
    match = re.search(
        r"(duoi|khong qua|toi da|<=?|nguong)\s*(\d{1,5})(?![\d.,])",
        text,
    )
    if match:
        return min(max(0, int(match[2]) - (match[1] in ('duoi', '<'))), 10_000)
    return 0 if 'het hang' in text and not re.search(r'(?:sap|gan) het hang', text) else 5
