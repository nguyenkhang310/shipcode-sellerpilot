"""Chinese shop questions, mapped onto the shared Vietnamese read grammar.

Only whole, unambiguous questions are mapped. Everything else keeps the
seller's words so the model can interpret them.
"""
import re
from functools import lru_cache

HAN = re.compile(r'[\u3400-\u9fff]')
# Hong Kong and Taiwan write traditional characters, and speech recognition may return either script.
CHINESE = ('zh', 'hk')


@lru_cache
def _script(name):
    from opencc import OpenCC  # Loaded with the first Chinese message.
    return OpenCC(name)


def simplified(text):
    return _script('t2s').convert(text) if HAN.search(text) else text


# Everyday words that differ in Hong Kong, applied after the characters are converted.
_HONG_KONG_WORDS = (
    ('户', '戶'), ('説', '說'), ('啓', '啟'), ('您', '你'), ('發布', '發佈'), ('信息', '資訊'), ('消息', '訊息'), ('視頻', '影片'),
    ('短信', '短訊'), ('登錄', '登入'), ('賬號', '帳戶'), ('賬戶', '帳戶'), ('到賬', '到帳'), ('屏幕', '螢幕'), ('照片', '相片'),
    ('打開', '開啟'), ('保存', '儲存'), ('設置', '設定'), ('搜索', '搜尋'), ('添加', '加入'), ('創建', '建立'), ('服務器', '伺服器'),
    ('快遞單號', '運單編號'), ('運單號', '運單編號'), ('快遞', '速遞'), ('待攬收', '待出貨'), ('跟蹤', '追蹤'), ('回復', '回覆'),
    ('鏈接', '連結'), ('發送', '傳送'), ('支持', '支援'), ('當前', '目前'), ('客戶', '顧客'), ('差評', '負評'),
)


def traditional(text, *, keep=()):
    """Written Chinese as Hong Kong readers expect it. Names in `keep` stay as the seller typed them."""
    if not text or not HAN.search(text):
        return text
    names = sorted({name for name in keep if name and HAN.search(name)}, key=len, reverse=True)
    if names:
        parts = re.split('(' + '|'.join(map(re.escape, names)) + ')', text)
        return ''.join(part if index % 2 else traditional(part) for index, part in enumerate(parts))
    text = _script('s2hk').convert(text)
    for word, local in _HONG_KONG_WORDS:
        text = text.replace(word, local)
    return text


def written(language, text, *, keep=()):
    """Chinese wording is kept once, in simplified characters, and converted for Hong Kong and Taiwan."""
    return traditional(text, keep=keep) if language == 'hk' else text


_CANTONESE_ONLY = re.compile(r'[嘅咗嚟喺佢啲嗰冇乜嘢咁噉哋嘥攞揾搵畀睇諗唞噃㗎啱]|唔(?![，,。！!\s]|$)|係咪|邊[個啲度]|幾多|點[樣呀解]|而家|依家|[尋琴]日|聽日|唔該')


def cantonese(text):
    return bool(_CANTONESE_ONLY.search(text))


def typed_language(text, language):
    """Simplified or traditional, from the characters themselves; `language` when they are the same in both."""
    if cantonese(text):
        return 'hk'
    changed = [sum(before != after for before, after in zip(text, _script(name).convert(text))) for name in ('t2s', 's2hk')]
    return language if changed[0] == changed[1] else 'hk' if changed[0] > changed[1] else 'zh'


# Cantonese questions follow the same order as Mandarin ones, so the words are enough.
_MANDARIN = tuple((re.compile(pattern), word) for pattern, word in (
    (r'[尋琴寻]日', '昨天'), (r'[聽听]日', '明天'), (r'而家|依家', '现在'), (r'[禮礼]拜', '星期'), (r'今[個个](?=月|星期)', '这个'),
    (r'[幾几]多', '多少'), (r'[幾几][錢钱]', '多少钱'), (r'[點点][樣样]', '怎么样'), (r'(?<=生意|情況|情况|業績|业绩|銷售|销售|銷量|销量|訂單|订单|店鋪|店铺|店舖|庫存|库存)[點点][呀啊]?$', '怎么样'),
    (r'[賣卖][晒曬]', '卖完'), (r'冇[貨货]', '没货'), (r'就[嚟來来]|就快', '快要'), (r'[邊边]啲', '哪些'), (r'[邊边][個个]', '哪个'),
    (r'啲(?:[乜咩]嘢|[乜咩])|[乜咩]嘢|乜|咩(?=[貨货商產产單单要])', '什么'), (r'[呢嗰]?[間间][舖鋪铺]', '店铺'), (r'唔好', '不要'), (r'睇(?:下|吓)', '看一下'), (r'睇', '看'), (r'[畀俾]', '给'),
    (r'[啲]', '些'), (r'冇', '没有'), (r'唔[該该]', '麻烦'), (r'多[謝谢]', '谢谢'), (r'唔', '不'), (r'咗', '了'), (r'嘅', '的'),
    (r'係', '是'), (r'哋', '们'), (r'呢[個个]', '这个'), (r'嗰[個个]', '那个'), (r'出[貨货]', '发货'), (r'[㗎喇啦囉咯噃]+$', ''),
))


def compact(text):
    """Simplified characters without spaces or punctuation, with Cantonese words read as Mandarin."""
    text = re.sub(r'[\s，。、,.!！?？;；:：~～…]+', '', text)
    for pattern, word in _MANDARIN:
        text = pattern.sub(word, text)
    return simplified(text).lower()


_NUMBERS = {'一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
            '十四': 14, '十五': 15, '二十': 20, '三十': 30}
_PERIOD = re.compile(
    r'(?P<before>前天)|(?P<yesterday>昨[天日])|(?P<today>今[天日])|(?P<tomorrow>明天)'
    r'|(?P<last_days>(?:最近|过去|近)(?:的)?(?P<days>\d{1,3}|[一二两三四五六七八九十]{1,3})[天日])'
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
_SHOP = re.compile(r'(?:我们|咱们|我|你)?间?(?:店铺|店里|商店|小店|铺头|铺|店|shop)(?:里)?')
_JOIN = r'(?:和|跟|与|同|对比|相比较|相比|比较|比起|比)'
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
    # Orders and their value in one breath: the overview says both.
    (rf'(?:有|接到|收到|来|成交|出|卖(?:出)?)?{_N}(?:订单|单)[,，、;；。.?？]?(?:和|跟|还有|以及)?'
     r'(?:(?:卖|售)(?:出)?|总?(?:金额|价值|营业额|销售额|成交额|订单金额)?)(?:是|有|值)?多少钱?', 'tong quan shop'),
    (r'已(?:送达|完成|签收)订单总?(?:金额|价值)是?(?:多少)?钱?', 'gia tri don da giao'),
    (r'客单价是?(?:多少)?|平均(?:每(?:单|个订单|笔订单)|订单|一单)(?:金额|价值)?是?(?:多少)?钱?', 'gia tri trung binh moi don'),
    (r'(?:实际)?(?:到账|入账|收款)(?:金额)?是?(?:多少)?钱?|实收(?:金额)?是?(?:多少)?钱?|收到多少钱', 'tien thuc thu'),
    (rf'(?:卖|售)(?:出|掉|出去)?{_N}(?:件(?:商品|产品|货)?|商品|产品|货)|销量是?(?:多少)?', 'ban duoc bao nhieu san pham'),
    (rf'(?:有|接到|收到|来|成交|出)?{_N}(?:订单|单)|订单(?:量|数量|数)是?(?:多少)?|订单有?{_N}', 'co bao nhieu don'),
    (r'总?(?:营业额|销售额|成交额|营收|收入|订单金额|流水)(?:是|有)?(?:多少)?钱?|(?:卖|售)(?:出)?多少钱|做(?:到)?多少(?:钱)?(?:生意)?', 'doanh so bao nhieu'),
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
    body = re.sub(r'^(?:我们|咱们)|的|了|一共|总共|大概', '', body)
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
