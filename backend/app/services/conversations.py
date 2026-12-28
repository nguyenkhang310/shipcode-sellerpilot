import json
import re
from datetime import date, datetime

from sqlalchemy import select

from app.ai.fallback import extract_sku, normalize_text, price_change
from app.ai.contracts import ParsedCommand
from app.ai.context import bounded_history
from app.ai.quick_reads import foreign_sales_text, quick_read, read_text, sales_metric_followup, sales_period_followup
from app.ai.text import assistant_text
from app.ai.money import money_mentions
from app.ai.small_talk import social_reply
from app.ai.money import plain
from app.integrations.ute_mall import ShopItemNotFoundError
from app.models.action import ActionProposal
from app.models.agent_run import AgentRun
from app.models.product_draft import ProductDraft
from app.services.product_drafts import draft_to_dict
from app.services.seller_tools import proposal_to_dict
from app.models.product_edit import ProductEditProposal
from app.services.product_edits import edit_to_dict
from app.services.chat_reports import build_chat_report
from app.services.advisor import read_memory


PRODUCT_REFERENCE = re.compile(
    r'\b(?:(?:san pham|mon|mau|mat hang|hang|cai) (?:nay|do|vua dang)|'
    r'(?:moi|vua) dang(?! (?:ky|nhap)\b)|(?:this|that) (?:product|item)|(?:just|recently) listed)\b'
)
ASK_PRODUCT = 'Bạn muốn tư vấn cho sản phẩm nào? Cho mình tên hoặc mã SKU nhé.'


def recent_runs(session, shop, conversation_id, limit=12):
    if not conversation_id:
        return []
    rows = session.scalars(select(AgentRun).where(
        AgentRun.conversation_id == str(conversation_id),
        AgentRun.shop_slug == (shop.seller_shop_slug or "local"),
    ).order_by(AgentRun.id.desc()).limit(limit)).all()
    return list(reversed(rows))


def conversation_memory(session, shop, conversation_id):
    reset = read_memory(session, shop, 'system').get('reset_at')
    since = datetime.fromisoformat(reset) if reset else None
    runs = recent_runs(session, shop, conversation_id, limit=24)
    if since:
        runs = [run for run in runs if run.created_at >= since]
    for index in range(len(runs) - 1, -1, -1):
        if runs[index].tool_name == 'forget_assistant_memory':
            return runs[index + 1:], runs[index].created_at
    return runs, since


def has_product_reference(message):
    return bool(PRODUCT_REFERENCE.search(plain(message).casefold()) or re.search(r'\bnó\b', message.casefold()))


def conversation_product(session, shop, conversation_id, runs, since=None, *, published_only=False):
    """Resolve one product from documented selections or this thread's listings."""
    if not conversation_id:
        return {}
    statuses = ('published',) if published_only else ('collecting', 'ready', 'published')
    query = select(ProductDraft).where(
        ProductDraft.conversation_id == str(conversation_id),
        ProductDraft.shop_slug == (shop.seller_shop_slug or 'local'),
        ProductDraft.status.in_(statuses),
    )
    if since:
        query = query.where(ProductDraft.updated_at >= since)
    draft = session.scalar(query.order_by(ProductDraft.updated_at.desc(), ProductDraft.id.desc()).limit(1))

    if not published_only:
        for run in reversed(runs):
            if draft and run.created_at <= draft.updated_at:
                break
            if run.product_draft_id:
                continue
            facts = json.loads(run.facts_json)
            selection = facts.get('live_product_selection') or facts
            selected = selection.get('selected_product') or selection
            sku = selected.get('sku')
            if 'items' in selection and not sku:
                items = selection['items']
                if len(items) != 1:
                    return {}
                sku = items[0].get('sku')
            if sku:
                return {'selected_product': product_by_sku(shop, sku)}

    if draft and draft.status == 'published' and draft.sku:
        return {'selected_product': product_by_sku(shop, draft.sku)}
    if draft:
        return {'draft_context': {'name': draft.name, 'description': draft.description,
                                  'category': draft.category_name, 'selling_price_vnd': draft.price_vnd,
                                  'stock': draft.stock, 'published': False}}
    return {}


def product_by_sku(shop, sku):
    try:
        return shop.get_item_by_sku(sku)
    except ShopItemNotFoundError:
        return {'sku': sku, 'found': False}


def refers_to_published_product(message):
    return bool(re.search(r'\b(?:vua dang|moi dang|just listed|recently listed)\b', plain(message).casefold()))


def contextual_read(message, runs, *, today):
    """Carry only the last known read scope into a short follow-up."""
    last = next((run for run in reversed(runs) if not (run.tool_name is None and social_reply(run.message))), None)
    if not last:
        return None
    text = foreign_sales_text(read_text(message))
    facts = json.loads(last.facts_json)
    reports = [item['sales_context'] for item in facts.get('live_results', []) if item.get('sales_context')]
    sales = facts if last.tool_name == 'get_shop_summary' else reports[0] if len(reports) == 1 else None
    if sales:
        period = sales_period_followup(text, today=today)
        if period:
            return ParsedCommand(intent='shop_summary', sales_metric=sales.get('sales_metric'), **period)
        related = sales_metric_followup(text, today=today)
        if related or re.fullmatch(r'(?:(?:vay|the) )?(?:con |la )?(?:(?:bao nhieu|may|nhieu|nhiu)(?: (?:don|tien|cai|chiec))?'
                                   r'|so don|tong gia tri|xem lai so lieu)(?: thi sao)?', text):
            end = sales.get('to_date') or sales.get('date')
            metric = related.sales_metric if related else sales.get('sales_metric')
            if related and related.model_fields_set & {'days', 'calendar_period', 'sales_period_issue'}:
                return related
            if not related and text.endswith((' cai', ' chiec')):
                metric = 'units'
            elif not related and re.search(r'\b(?:tien|gia tri)\b', text):
                metric = 'order_value'
            elif not related and re.search(r'\bdon\b', text):
                metric = 'orders'
            if 'all_order_status_counts' in sales and metric == sales.get('sales_metric'):
                return ParsedCommand(intent='shop_summary', sales_metric=metric)
            return ParsedCommand(intent='shop_summary', day=date.fromisoformat(end) if end else today,
                                 days=sales.get('days', 1) if not sales.get('calendar_period') else None,
                                 calendar_period=sales.get('calendar_period'), sales_metric=metric,
                                 compare_yesterday=sales.get('compare_yesterday', False))
    selected = facts.get('live_product_selection') or facts
    if selected.get('selected_product'):
        selected = selected['selected_product']
    sku = selected.get('sku')
    items = selected.get('items') or []
    if not sku and len(items) == 1:
        sku = items[0].get('sku')
    if not sku or selected.get('found') is False:
        return None
    if not re.fullmatch(r'(?:(?:con )?(?:mon|mau|cai|san pham|hang|ma) (?:do|nay) |no |con )?'
                        r'(?:(?:con(?: lai)?|gia(?: ban)?|ton kho) )?(?:bao nhieu|may|nhieu|nhiu)(?: (?:tien|cai|chiec|hang|san pham))?'
                        r'|(?:(?:mon|mau|cai|san pham|hang|ma) (?:do|nay) |no )?gia (?:sao|the nao)', text):
        return None
    return quick_read(f'SKU {sku} giá bao nhiêu', today=today)


def resolve_message(message, runs):
    """Resolve references only from server-observed tools, never from LLM guesses."""
    text = normalize_text(message)
    if not runs:
        return message
    meaningful = [run for run in runs if not (run.intent == 'unknown' and run.tool_name is None and social_reply(run.message))]
    if not meaningful:
        return message
    last = meaningful[-1]
    facts = json.loads(last.facts_json)
    # Keep the last unambiguous tool selection through acknowledgements/advice.
    # A new search (including an empty search) replaces that selection.
    for prior in reversed(runs):
        prior_facts = json.loads(prior.facts_json)
        if "items" in prior_facts or "sku" in prior_facts or "selected_product" in prior_facts:
            facts = prior_facts
            break
    if facts.get("selected_product"):
        facts = {**facts, **facts["selected_product"]}
    selected_sku = None
    choice = re.search(r"(?:thứ|thu|số|so)\s*(\d+)", text)
    items = facts.get("items", [])
    if choice:
        if not 0 < int(choice.group(1)) <= len(items):
            return message  # An invalid selection must never default to another item.
        selected_sku = items[int(choice.group(1)) - 1].get("sku")
    elif any(word in text for word in ("đầu tiên", "dau tien")) and items:
        selected_sku = items[0].get("sku")
    elif len(items) == 1:
        selected_sku = items[0].get("sku")
    elif facts.get("sku") and facts.get("found") is not False:
        selected_sku = facts["sku"]

    explicit = extract_sku(text)
    # Whole words only: "giao hàng" is not "gia", and "gia đình" is not "giá" once accents are typed.
    words = "nó|cái này|mẫu này|sản phẩm này|mã này|giá|tồn|còn|thứ|đầu tiên"
    if plain(text) == text:
        words = "cai nay|mau nay|san pham nay|ma nay|gia|ton|con|thu|dau tien"
    reference = re.search(rf"(?<!\w)(?:{words})(?!\w)", text)
    if not explicit and selected_sku and reference:
        return message + "\nSKU " + selected_sku
    # A bare SKU or bare price can complete the immediately previous clarification.
    missing = facts.get("missing_fields", [])
    if last.intent == "change_price" and missing:
        if explicit and "sku" in missing:
            earlier = normalize_text(last.message)
            old_price, difference = price_change(earlier, sku=extract_sku(earlier))
            if difference is not None:
                return f"{'Tăng' if difference > 0 else 'Giảm'} giá SKU {explicit} {'thêm' if difference > 0 else 'bớt'} {abs(difference)}đ"
            return f"Đổi giá SKU {explicit}" + (f" thành {old_price}đ" if old_price is not None else "")
        money = money_mentions(text.strip(' .!?'))
        money_only = len(money) == 1 and money[0].start == 0 and money[0].end == len(text.strip(' .!?'))
        if "new_price_vnd" in missing and facts.get("sku") and money_only:
            return f"Đổi giá SKU {facts['sku']} thành {message}"
    return message


def history_messages(runs):
    last_reset = next((i for i in range(len(runs) - 1, -1, -1)
                       if runs[i].tool_name == 'forget_assistant_memory'), None)
    if last_reset is not None:
        runs = runs[last_reset + 1:]
    result = []
    for run in runs[-12:]:
        result.append({'role': 'user', 'content': run.message})
        # A failed generation is not evidence that the next generation is also
        # offline. Keep the seller's question without feeding error text back.
        if not (run.intent == 'unknown' and run.mode == 'fallback' and run.fallback_reason):
            result.append({'role': 'assistant', 'content': assistant_text(run.answer)})
    return bounded_history(result)


def run_data(session, run):
    proposal = session.get(ActionProposal, run.proposal_id) if run.proposal_id else None
    product_draft = session.get(ProductDraft, run.product_draft_id) if run.product_draft_id else None
    product_edit = session.get(ProductEditProposal,run.product_edit_proposal_id) if run.product_edit_proposal_id else None
    facts = json.loads(run.facts_json)
    draft_data = draft_to_dict(product_draft) if product_draft else None
    if draft_data and product_draft.status == 'collecting':
        draft_data['missing_fields'] = list(dict.fromkeys(facts.get('pending_fields', []) + draft_data['missing_fields']))
    return {
        "run_id": run.id, "conversation_id": run.conversation_id,
        "answer": assistant_text(facts.get('live_spoken_answer') or facts.get('shown_answer') or run.answer), "intent": run.intent, "mode": run.mode,
        "provider": run.provider, "model": run.model, "fallback_reason": run.fallback_reason,
        "tool": run.tool_name, "facts": facts,
        "proposal": proposal_to_dict(proposal) if proposal else None,
        "product_edit_proposal": edit_to_dict(product_edit) if product_edit else None,
        "product_draft": draft_data,
        "suggestions": [], "integration_mode": "local_store",
        "report": build_chat_report(run.tool_name, facts),
    }


def shown_message(run, facts):
    """The seller's own words. The stored message can be their Vietnamese translation."""
    return facts.get('live_spoken_message') or facts.get('shown_message') or run.message


def turn_data(session, run):
    response = run_data(session, run)
    return {'message': shown_message(run, response['facts']),
            'created_at': run.created_at.isoformat() + 'Z', 'response': response}
