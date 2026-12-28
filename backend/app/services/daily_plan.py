"""Read-only morning workflow. Order writes use the existing versioned order API."""
import asyncio
import re
import sqlite3
from datetime import datetime, timezone

from pydantic import ValidationError

from app.ai.advisor_contracts import DailyTools
from app.ai.contracts import AIProviderError
from app.ai.quick_reads import read_text
from app.integrations import management
from app.integrations.order_management import _read
from app.integrations.ute_mall import ShopDatabaseError


def daily_plan(shop, tasks, tools=None):
    selected = tools or ('inventory', 'orders', 'reviews')
    steps = []
    orders = []
    try:
        with shop._connect() as connection:
            connection.execute('BEGIN')
            # Prioritize actual stockouts ahead of orders, then other low stock.
            low = (management._product_rows(connection, shop, low=True, limit=3)
                   if 'inventory' in selected else {'total': 0, 'items': []})
            if low['total']:
                steps.append({'kind': 'inventory', 'count': low['total'],
                              'sample': [{'sku': p['sku'], 'stock': p['stock']} for p in low['items']]})
            if 'orders' in selected and tasks['pending_orders']:
                scope, params = management._scope(connection, shop, 'order')
                rows = connection.execute(
                    f"""SELECT id FROM "order" WHERE {scope} AND status='pending' AND created_at<=?
                        ORDER BY created_at, id LIMIT 10""",
                    [*params, datetime.now(timezone.utc).replace(tzinfo=None).isoformat(sep=' ')])
                for row in rows:
                    order = _read(connection, shop, row['id'])
                    if not order['items'] or any(not line['name'] for line in order['items']):
                        continue
                    orders.append({key: order[key] for key in ('id', 'version', 'total_vnd', 'created_at')} |
                                  {'units': sum(line['quantity'] for line in order['items'])})
                urgent = low['items'] and low['items'][0]['stock'] <= 0
                steps.insert(1 if urgent else 0, {'kind': 'orders', 'count': tasks['pending_orders']})
            if 'reviews' in selected and tasks['unanswered_reviews']:
                step = {'kind': 'reviews', 'count': tasks['unanswered_reviews']}
                if 'rating' in management._columns(connection, 'review'):
                    scope, params = management._scope(connection, shop, 'product', 'p')
                    step['critical'] = connection.execute(
                        f'''SELECT COUNT(*) FROM review r JOIN product p ON p.id=r.product_id
                            WHERE {scope} AND r.seller_reply IS NULL AND r.rating<=2''', params).fetchone()[0]
                steps.append(step)
            if tools:
                steps.sort(key=lambda item: tools.index(item['kind']))
    except sqlite3.Error as error:
        raise ShopDatabaseError('Cannot prepare daily plan') from error
    return {'steps': steps, 'orders': orders}


def is_daily_request(message):
    text = read_text(message)
    return bool(re.search(r'\b(?:viec (?:buoi sang|can lam hom nay)|ke hoach buoi sang|'
                     r'xac nhan (?:(?:tat ca|toan bo|hang loat) (?:cac )?|cac )don (?:hang )?(?:dang )?cho|'
                     r'morning (?:brief|plan|tasks)|daily plan|confirm all pending orders)\b', text))


async def plan_for_chat(shop, message, provider):
    if not is_daily_request(message):
        return None
    tools = None
    choose = getattr(provider, 'select_daily_tools', None)
    if callable(choose):
        counts = management.dashboard(shop, 1)['tasks']
        try:
            async with asyncio.timeout(5):
                result = DailyTools.model_validate(await choose(message, counts=counts))
                tools = list(dict.fromkeys(result.tools))
        except (TimeoutError, AIProviderError, ValidationError):
            # Every step also works locally when inference is unavailable.
            pass
    return morning_answer(shop, message, tools=tools)


def morning_answer(shop, message, language='vi', *, tools=None):
    if not is_daily_request(message):
        return None
    text = read_text(message)
    en = language == 'en' or bool(re.search(r'\b(?:morning|daily|confirm)\b', text))
    stats = management.dashboard(shop, 1)
    plan = daily_plan(shop, stats['tasks'], tools)
    labels = {'orders': 'Review pending orders' if en else 'Duyệt đơn chờ xác nhận',
              'inventory': 'Check low stock' if en else 'Kiểm tra hàng sắp hết',
              'reviews': 'Reply to reviews' if en else 'Phản hồi đánh giá'}
    lines = [f"{i}. {labels[s['kind']]} ({s['count']})" for i, s in enumerate(plan['steps'], 1)]
    for step in plan['steps']:
        if step.get('sample'):
            samples = ', '.join(f"{item['sku']} × {item['stock']}" for item in step['sample'])
            lines.append(('Lowest stock: ' if en else 'Tồn thấp nhất: ') + samples)
        if step.get('critical'):
            lines.append(f"Prioritize {step['critical']} reviews with 1–2 stars." if en else
                         f"Ưu tiên {step['critical']} đánh giá 1–2 sao.")
    if plan['orders']:
        ids = ', '.join(f"#{o['id']}" for o in plan['orders'])
        lines.append((f'Open Home → Daily plan to review {ids}. No orders changed.' if en else
                      f'Vào Quản lý → Kế hoạch hôm nay để duyệt {ids}. Mình chưa thay đổi đơn nào.'))
    return {'answer': '\n'.join(lines) or ('No pending tasks in this selection.' if en else 'Hiện không có việc chờ trong phạm vi vừa kiểm tra.'),
            'facts': {'daily_steps': plan['steps']}, 'tool': 'prepare_daily_plan', 'tool_arguments': {'tools': tools or ['inventory', 'orders', 'reviews']}}
