"""Read-only morning workflow. Order writes use the existing versioned order API."""
import asyncio
import re
import sqlite3
from datetime import datetime, timezone

from pydantic import ValidationError

from app.ai.advisor_contracts import DailyTools
from app.ai.chinese import CHINESE, HAN, compact, written
from app.ai.contracts import AIProviderError
from app.ai.quick_reads import read_text
from app.integrations import management
from app.integrations.order_management import _read
from app.integrations.ute_mall import ShopDatabaseError

KINDS = ('inventory', 'orders', 'reviews')
BATCH_LIMIT = 10
_REQUEST = re.compile(
    r"\b(?:viec (?:buoi sang|sang nay|can lam hom nay|hom nay can lam)|ke hoach (?:buoi sang|hom nay|trong ngay)"
    r"|hom nay (?:(?:minh|toi|shop) )?(?:can|phai) lam (?:nhung )?(?:gi|viec gi)"
    r"|(?:xac nhan|duyet) (?:nhanh )?(?:tat ca|toan bo|hang loat|het) (?:(?:cac|nhung) )?don(?: hang)?(?: (?:dang )?cho(?: xac nhan)?)?"
    r"|(?:xac nhan|duyet) (?:cac|nhung) don (?:hang )?(?:dang )?cho(?: xac nhan)?"
    r"|morning (?:brief(?:ing)?|plan|tasks)|daily plan|today\W?s (?:plan|tasks|to ?do(?: list)?)"
    r"|what (?:do|should) (?:i|we) (?:need to |have to )?do (?:today|this morning)"
    r"|(?:confirm|approve) all (?:the )?(?:pending |new |waiting )?orders)\b")
_CHINESE = re.compile(r'(?:今天|今日|早上|上午)的?(?:计划|任务|待办(?:事项)?|工作安排)|(?:今天|今日|早上)(?:我|我们|店铺|店里)?(?:(?:要|该|应该|需要)做(?:什么|哪些(?:事情?)?)|有(?:什么|哪些)(?:事情?)?要(?:做|处理))'
                      r'|(?:一键|批量)确认订单|确认(?:所有|全部)(?:待确认)?的?订单')
# These name other work: a campaign, a video or one product rather than the queue of the day.
_OTHER_WORK = re.compile(r'\b(?:sku|tiktok|tik tok|video|quang cao|content|marketing|livestream|khuyen mai|campaign|ads)\b|视频|广告|直播|促销')
_APPROVAL = re.compile(r'\b(?:xac nhan|duyet|confirm|approve)\b|确认')
_TOPICS = {'orders': r'\bdon(?: hang)?\b|\borders?\b|订单',
           'inventory': r'\b(?:ton kho|hang ton|kho|sap het|het hang|nhap (?:them )?hang|stock|inventory|restock)\b|库存|缺货|补货',
           'reviews': r'\b(?:danh gia|reviews?|feedback)\b|评价|评论'}
_FILLER = re.compile(r'\b(?:lap|cho|minh|toi|giup|hay|ban|xem|shop|nhe|nha|di|a|oi|la|gi|please|my|me|the|prepare|make|show|give|today|hom nay|for|is|what|s)\b'
                     r'|请|帮我|给我|制定|看看|一下|吧|是什么|有哪些')


def daily_plan(shop, tasks, tools=None):
    selected = tools or KINDS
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
                        ORDER BY created_at, id LIMIT {BATCH_LIMIT}""",
                    [*params, datetime.now(timezone.utc).replace(tzinfo=None).isoformat(sep=' ')])
                for row in rows:
                    order = _read(connection, shop, row['id'])
                    if not order['items'] or any(not line['name'] for line in order['items']):
                        continue
                    orders.append({key: order[key] for key in ('id', 'version', 'total_vnd', 'created_at')} |
                                  {'units': sum(line['quantity'] for line in order['items']),
                                   'title': order['items'][0]['name'], 'lines': len(order['items'])})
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


def _written(message):
    """The request as the two patterns read it: plain Vietnamese and English, or compact Chinese."""
    return (compact(message), _CHINESE) if HAN.search(message) else (read_text(message), _REQUEST)


def is_daily_request(message):
    text, pattern = _written(message)
    return bool(pattern.search(text)) and not _OTHER_WORK.search(text)


def _goal(message):
    """What the seller added to the plain request, such as "reviews first"."""
    text, pattern = _written(message)
    rest = _FILLER.sub(' ', pattern.sub(' ', text, count=1))
    return rest if re.search(r'[^\W\d_]{2}', rest) or HAN.search(rest) else ''


def _named_order(message):
    """The same priorities read without a model."""
    text, _ = _written(message)
    goal = _goal(message)
    named = sorted((match.start(), kind) for kind, words in _TOPICS.items() if (match := re.search(words, goal)))
    named = [kind for _, kind in named] or (['orders'] if _APPROVAL.search(text) else [])
    if not named:
        return None
    if re.search(r'\b(?:khong can|bo qua|tru|skip|except|without)\b|不要|不用|除了', goal):
        return [kind for kind in KINDS if kind not in named] or None
    return named if re.search(r'\b(?:chi|only|just)\b|只', goal) else named + [kind for kind in KINDS if kind not in named]


async def plan_for_chat(shop, message, provider):
    if not is_daily_request(message):
        return None
    tasks = management.dashboard(shop, 1)['tasks']
    tools = _named_order(message)
    choose = getattr(provider, 'select_daily_tools', None)
    # The plain request has one right answer. The model is asked only when the seller sets a goal.
    if callable(choose) and _goal(message):
        try:
            async with asyncio.timeout(5):
                result = DailyTools.model_validate(await choose(message, counts=tasks))
                tools = list(dict.fromkeys(result.tools))
        except (TimeoutError, AIProviderError, ValidationError):
            # Every step also works locally when inference is unavailable.
            pass
    return morning_answer(shop, message, tasks=tasks, tools=tools)


def morning_answer(shop, message, language='vi', *, tasks=None, tools=None):
    if not is_daily_request(message):
        return None
    tasks = tasks or management.dashboard(shop, 1)['tasks']
    tools = tools or _named_order(message)
    plan = daily_plan(shop, tasks, tools)
    facts = {'daily_steps': plan['steps'], 'daily_order_ids': [order['id'] for order in plan['orders']],
             'daily_tools': list(tools or KINDS)}
    return {'answer': plan_answer(facts, language), 'facts': facts, 'tool': 'prepare_daily_plan',
            'tool_arguments': {'tools': facts['daily_tools']}}


_WORDS = {
    'vi': {'intro': 'Hôm nay bạn nên làm theo thứ tự này:', 'orders': '**Duyệt đơn chờ xác nhận** · {count} đơn',
           'inventory': '**Kiểm tra hàng sắp hết** · {count} sản phẩm', 'reviews': '**Trả lời đánh giá** · {count} đánh giá',
           'sample': 'Thấp nhất: {list}.', 'stock': '{sku} còn {stock}', 'empty': '{sku} đã hết', 'critical': 'Ưu tiên {count} đánh giá 1–2 sao.',
           'ready': 'Có thể duyệt ngay: {ids}. Mình chưa thay đổi đơn nào. Bạn xem trước và xác nhận trong **Quản lý → Việc cần làm**.',
           'clear': 'Hiện không còn đơn chờ, hàng sắp hết hay đánh giá nào cần xử lý.', 'clear_part': 'Không có việc chờ trong phần bạn hỏi.'},
    'en': {'intro': 'Here’s the order I’d work in today:', 'orders': '**Confirm pending orders** · {count} order{s}',
           'inventory': '**Check low stock** · {count} product{s}', 'reviews': '**Reply to reviews** · {count} review{s}',
           'sample': 'Lowest: {list}.', 'stock': '{sku} has {stock} left', 'empty': '{sku} is sold out', 'critical': 'Start with the 1–2 star reviews ({count}).',
           'ready': 'Ready to confirm: {ids}. I haven’t changed any orders. Preview and confirm them in **Overview → To do**.',
           'clear': 'No pending orders, low stock or unanswered reviews right now.', 'clear_part': 'Nothing is waiting in the part you asked about.'},
    'zh': {'intro': '建议今天按这个顺序处理：', 'orders': '**确认待处理订单** · {count} 笔', 'inventory': '**检查库存不足的商品** · {count} 个',
           'reviews': '**回复评价** · {count} 条', 'sample': '库存最低：{list}。', 'stock': '{sku} 剩 {stock} 件', 'empty': '{sku} 已售罄', 'critical': '先回复 {count} 条 1–2 星评价。',
           'ready': '可以马上确认：{ids}。我还没有改动任何订单。请在**概览 → 待办**中预览并确认。',
           'clear': '目前没有待确认订单、库存不足的商品或未回复的评价。', 'clear_part': '你问的部分目前没有待办事项。'},
}


def plan_answer(facts, language='vi'):
    chinese = language in CHINESE
    words, comma = _WORDS['zh' if chinese else language], '、' if chinese else ', '
    words = {key: written(language, text) for key, text in words.items()}
    if not facts['daily_steps']:
        return words['clear'] if set(facts['daily_tools']) == set(KINDS) else words['clear_part']
    lines = [words['intro']]
    for number, step in enumerate(facts['daily_steps'], 1):
        line = f"{number}. " + words[step['kind']].format(count=step['count'], s='' if step['count'] == 1 else 's')
        if step.get('sample'):
            line += '\n   ' + words['sample'].format(list=comma.join(
                words['stock' if item['stock'] > 0 else 'empty'].format(**item) for item in step['sample']))
        if step.get('critical'):
            line += '\n   ' + words['critical'].format(count=step['critical'])
        lines.append(line)
    if facts['daily_order_ids']:
        lines.append('\n' + words['ready'].format(ids=comma.join(f'#{number}' for number in facts['daily_order_ids'])))
    return '\n'.join(lines)
