"""Chinese shop questions, mapped onto the shared Vietnamese read grammar.

Only whole, unambiguous questions are mapped. Everything else keeps the
seller's words so the model can interpret them.
"""
import re

HAN = re.compile(r'[\u3400-\u9fff]')
# Speech recognition may return either script. Only characters used by the
# phrases below need folding.
_TRADITIONAL = str.maketrans(
    '確認發佈刪訂單產記憶這個嗎貨銷額週買賣時間過現價數庫鋪裡裏麼樣幾幫請問給訴顯總營業實際帳賬達簽運輸況績對與較兩圖報錢後將條點沒關開無號碼們來進為張應該還從檢執',
    '确认发布删订单产记忆这个吗货销额周买卖时间过现价数库铺里里么样几帮请问给诉显总营业实际账账达签运输况绩对与较两图报钱后将条点没关开无号码们来进为张应该还从检执',
)


def simplified(text):
    return text.translate(_TRADITIONAL)


def compact(text):
    """Simplified characters without spaces or punctuation."""
    return re.sub(r'[\s，。、,.!！?？;；:：~～…]+', '', simplified(text).lower())


_NUMBERS = {'一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
            '十四': 14, '十五': 15, '二十': 20, '三十': 30}
_PERIOD = re.compile(
    r'(?P<before>前天)|(?P<yesterday>昨[天日])|(?P<today>今[天日])|(?P<tomorrow>明天)'
    r'|(?P<last_days>(?:最近|过去|近)(?:的)?(?P<days>\d{1,3}|[一二两三四五六七八九十]{1,3})天)'
    r'|(?P<seven>(?:最近|过去|近)(?:的)?(?:一|1)(?:个)?(?:周|星期))|(?P<thirty>(?:最近|过去|近)(?:的)?(?:一|1)个月)'
    r'|(?P<last_week>上(?:个)?(?:周|星期))|(?P<this_week>[这本](?:个)?(?:周|星期))|(?P<next_week>下(?:个)?(?:周|星期))'
    r'|(?P<last_month>上(?:个)?月)|(?P<this_month>[这本](?:个)?月)|(?P<next_month>下(?:个)?月)'
    r'|(?P<date>(?:(?P<year>\d{4})年)?(?P<month>\d{1,2})月(?P<day>\d{1,2})[日号])'
)
_FIXED = {'before': 'hom kia', 'yesterday': 'hom qua', 'today': 'hom nay', 'tomorrow': 'ngay mai',
          'seven': '7 ngay qua', 'thirty': '30 ngay qua', 'last_week': 'tuan truoc', 'this_week': 'tuan nay',
          'next_week': 'tuan sau', 'last_month': 'thang truoc', 'this_month': 'thang nay', 'next_month': 'thang sau'}
_LEAD = re.compile(r'^(?:你好|您好|嗨|喂|麻烦|请问|请|帮忙|帮我|给我|告诉我|我想知道|我想看|想看|看看|看一下|看下|查一下|查查|查看|查询|查|显示|看|那么|那)+')
_TAIL = re.compile(r'(?:呢|吗|嘛|啊|呀|哦|吧|谢谢|一下)+$')
_SHOP = re.compile(r'(?:我们|咱们|我|你)?(?:店铺|店里|商店|小店|店|shop)(?:里)?')
_JOIN = r'(?:和|跟|与|对比|相比较|相比|比较|比起|比)'
_N = r'(?:多少|几)(?:个|笔|张|份)?'
_STATUSES = (
    ('cho xac nhan', r'(?:等)?待确认|未确认|待处理'),
    ('cho lay hang', r'(?:等)?待(?:取货|取件|揽收|发货)|未发货'),
    ('dang giao', r'(?:正在)?(?:运输|配送|派送)中|已发货|在路上'),
    ('da giao', r'已(?:送达|签收|完成|交付)|送达|配送成功'),
    ('da huy', r'已?(?:被)?取消'),
    ('da hoan', r'已?退(?:货|回)'),
)
_METRICS = (
    (r'已(?:送达|完成|签收)订单总?(?:金额|价值)是?(?:多少)?钱?', 'gia tri don da giao'),
    (r'客单价是?(?:多少)?|平均(?:每(?:单|个订单|笔订单)|订单|一单)(?:金额|价值)?是?(?:多少)?钱?', 'gia tri trung binh moi don'),
    (r'(?:实际)?(?:到账|入账|收款)(?:金额)?是?(?:多少)?钱?|实收(?:金额)?是?(?:多少)?钱?|收到多少钱', 'tien thuc thu'),
    (rf'(?:卖|售)(?:出|掉|出去)?{_N}(?:件(?:商品|产品|货)?|商品|产品|货)|销量是?(?:多少)?', 'ban duoc bao nhieu san pham'),
    (rf'(?:有|接到|收到|来|成交|出)?{_N}(?:订单|单)|订单(?:量|数量|数)是?(?:多少)?|订单有?{_N}', 'co bao nhieu don'),
    (r'总?(?:营业额|销售额|成交额|营收|收入|订单金额|流水)(?:是|有)?(?:多少)?钱?|(?:卖|售)(?:出)?多少钱', 'doanh so bao nhieu'),
    (r'(?:生意|销售|经营|业绩|整体)?(?:情况|概况|数据|总览|报告|报表)?(?:怎么样|如何|咋样)|(?:生意|销售|经营)?(?:情况|概况|总览|报告|报表)', 'tong quan shop'),
)


def chinese_sales_text(text):
    """Return the Vietnamese form of one whole reporting question, or the text unchanged."""
    value = _TAIL.sub('', _LEAD.sub('', compact(text)))
    periods = []

    def period(match):
        kind = match.lastgroup if match.lastgroup in _FIXED else next(name for name in ('last_days', 'date') if match[name])
        if kind == 'last_days':
            days = int(match['days']) if match['days'].isdecimal() else _NUMBERS.get(match['days'])
            if days is None:
                return match[0]
            periods.append(f'{days} ngay qua')
        elif kind == 'date':
            year = f"/{match['year']}" if match['year'] else ''
            periods.append(f"{int(match['day'])}/{int(match['month'])}{year}")
        else:
            periods.append(_FIXED[kind])
        return '|'

    body = _PERIOD.sub(period, value)
    prefix = ''
    if body.startswith(('其中', '|其中')):
        prefix, body = 'trong do ', body.replace('其中', '', 1)
    compared = len(periods) == 2 and bool(re.search(_JOIN, body))
    body = _SHOP.sub('', body.replace('|', ''))
    body = re.sub(r'的|了|一共|总共|大概', '', body)
    if len(periods) > 1:
        body = re.sub(rf'^{_JOIN}+|{_JOIN}+$', '', body)
    body = _TAIL.sub('', body)
    suffix = ' '.join(periods)
    if compared and set(periods) == {'hom nay', 'hom qua'}:
        suffix = 'hom nay so voi hom qua'
        body = body or '情况'
    if not body:
        return f'con {suffix}' if len(periods) == 1 else text
    for label, pattern in _STATUSES:
        match = re.fullmatch(rf'有?{_N}(?P<a>{pattern})(?:订单|单)|(?P<b>{pattern})(?:订单|单)?有?(?:{_N}(?:订单|单)?|数量|数)'
                             rf'|(?P<c>{pattern})订单|有?{_N}(?:订单|单)(?:是|被)?(?P<d>{pattern})'
                             rf'|订单有?{_N}(?P<e>{pattern})', body)
        # "取消订单" on its own is an instruction, not a question about cancelled orders.
        if match and not (match['c'] and not match['c'].startswith(('已', '待', '等', '未', '在', '正', '运', '配', '派'))):
            return f'{prefix}co bao nhieu don {label} {suffix}'.strip()
    for pattern, metric in _METRICS:
        if re.fullmatch(pattern, body):
            return f'{prefix}{metric} {suffix}'.strip()
    return text


def asks_to_remove_product(text):
    """An explicit request in English or Chinese; the seller still has to confirm the review."""
    if HAN.search(text):
        value = compact(text)
        return bool(re.search(r'删除|删掉|删了|移除|下架', value)
                    and not re.search(r'吗|如果|怎么|如何|所有|全部|应该|要不要|能不能|不要|别|草稿|记忆|订单', value))
    value = text.casefold()
    return bool(re.search(r'\b(?:delete|remove|take down)\b', value)
                and not re.search(r"\?|\b(?:if|how|all|every|should|don't|do not|never|draft|memory|order|photo|image)\b", value))
