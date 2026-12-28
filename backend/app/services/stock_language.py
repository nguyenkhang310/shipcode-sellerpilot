"""Stock and catalogue answers in English and Chinese, written from the same facts as the Vietnamese ones.

They need no translation call, so they also work when no AI provider is reachable.
"""
from app.ai.chinese import written


def _money(value):
    return f'{int(value):,}₫'


def _name(item, key):
    return item[key] + (f" · {item['variant_title']}" if item.get('variant_title') else '')


def _english(tool, facts):
    if tool == 'get_inventory_overview':
        low, empty = facts['low_stock_count'], facts['out_of_stock_count']
        issues = ([f'**{low}** running low'] if low else []) + ([f'**{empty}** sold out'] if empty else [])
        return (f"Your shop sells **{facts['active_product_count']:,} products** with **{facts['unit_count']:,} units** in stock."
                + (f" SKUs to check: {' and '.join(issues)}." if issues else ''))
    if tool == 'get_inventory':
        if facts.get('found') is False:
            return f"I couldn’t find SKU **{facts['sku']}** in your shop. Check the SKU or send me the product name."
        answer = (f"**{_name(facts, 'product_name')}** has **{facts['stock']:,} left**, priced at "
                  f"**{_money(facts['price_vnd'])}**.\n\nSKU: {facts['sku']}")
        return answer + ('\nThis item is not on sale.' if not facts.get('is_active') else
                         '\nThis item is sold out.' if facts['stock'] == 0 else
                         '\nStock is low, so you may want to plan a restock.' if facts['stock'] <= 5 else '')
    if tool == 'get_low_stock':
        items, threshold = facts['items'], facts['threshold']
        if not items:
            return ('Nothing is sold out right now.' if threshold == 0 else
                    f'Nothing is down to **{threshold} or fewer** right now.')
        count = f"{'At least ' if len(items) == 50 else ''}**{len(items)} {'SKU' if len(items) == 1 else 'SKUs'}**"
        state = (('is' if len(items) == 1 else 'are') + ' sold out' if threshold == 0 else
                 ('has' if len(items) == 1 else 'have') + f' **{threshold} or fewer** left')
        rows = [f"\n\n• **{_name(item, 'product_name')}** · "
                + (f"**{item['stock']} left**" if item['stock'] else 'sold out') + f"\n  SKU: {item['sku']}" for item in items[:5]]
        more = len(items) - 5
        return f'{count} {state}.' + ''.join(rows) + (f"\n\n**{more} more** in the list." if more > 0 else '')
    if tool == 'search_products':
        if not facts['items']:
            return ('I couldn’t find a product with that name in that price range. Try another price range.'
                    if facts.get('min_price_vnd') is not None or facts.get('max_price_vnd') is not None else
                    'I couldn’t find a matching product. Try a shorter name or send me the SKU.')
        total = facts['total']
        return f"I found **{total:,} matching {'product' if total == 1 else 'products'}**." + ''.join(
            f"\n\n• **{item['name']}** — **{_money(item['price_vnd'])}**, **{item['stock']:,}** in stock.\n  SKU: {item['sku']}"
            for item in facts['items'][:5])
    return None


def _chinese(tool, facts):
    if tool == 'get_inventory_overview':
        low, empty = facts['low_stock_count'], facts['out_of_stock_count']
        issues = ([f'**{low} 个 SKU** 库存不足'] if low else []) + ([f'**{empty} 个 SKU** 已售罄'] if empty else [])
        return (f"店铺在售 **{facts['active_product_count']:,} 个商品**，库存共 **{facts['unit_count']:,} 件**。"
                + (f"其中{'，'.join(issues)}。" if issues else ''))
    if tool == 'get_inventory':
        if facts.get('found') is False:
            return f"店里没有找到 SKU **{facts['sku']}**。请检查 SKU，或把商品名称发给我。"
        answer = (f"**{_name(facts, 'product_name')}** 还剩 **{facts['stock']:,} 件**，售价 "
                  f"**{_money(facts['price_vnd'])}**。\n\nSKU: {facts['sku']}")
        return answer + ('\n该商品目前未上架。' if not facts.get('is_active') else
                         '\n该商品已售罄。' if facts['stock'] == 0 else
                         '\n库存偏低，可以考虑安排补货。' if facts['stock'] <= 5 else '')
    if tool == 'get_low_stock':
        items, threshold = facts['items'], facts['threshold']
        if not items:
            return '目前没有售罄的 SKU。' if threshold == 0 else f'目前没有库存在 **{threshold} 件**及以下的 SKU。'
        count = f"{'至少有' if len(items) == 50 else '有'} **{len(items)} 个 SKU** "
        rows = [f"\n\n• **{_name(item, 'product_name')}** · "
                + (f"剩 **{item['stock']} 件**" if item['stock'] else '已售罄') + f"\n  SKU: {item['sku']}" for item in items[:5]]
        more = len(items) - 5
        return (count + ('已售罄。' if threshold == 0 else f'库存在 **{threshold} 件**及以下。') + ''.join(rows)
                + (f'\n\n列表中还有 **{more} 个** SKU。' if more > 0 else ''))
    if tool == 'search_products':
        if not facts['items']:
            return ('这个价格范围内没有找到对应名称的商品，可以换一个价格范围试试。'
                    if facts.get('min_price_vnd') is not None or facts.get('max_price_vnd') is not None else
                    '没有找到匹配的商品。请换个更短的名称，或发送 SKU。')
        return f"找到 **{facts['total']:,} 个匹配的商品**。" + ''.join(
            f"\n\n• **{item['name']}** — **{_money(item['price_vnd'])}**，库存 **{item['stock']:,} 件**。\n  SKU: {item['sku']}"
            for item in facts['items'][:5])
    return None


def stock_answer(tool, facts, language):
    """The answer, or None for tools and facts that have no fixed wording."""
    if language == 'en':
        return _english(tool, facts)
    names = [item.get(key) for item in (facts, *(facts.get('items') or ())) for key in ('product_name', 'name', 'variant_title')]
    return written(language, _chinese(tool, facts), keep=names)
