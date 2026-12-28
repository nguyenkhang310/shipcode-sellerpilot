"""Read models shared by the mobile manager and the seller assistant."""
import sqlite3
import unicodedata
from datetime import datetime, time, timedelta, timezone

from app.integrations.ute_mall import ShopDatabaseError, UTEMallRepository


def _search_text(value):
    value = unicodedata.normalize("NFKD", str(value or "").casefold().replace("đ", "d"))
    return "".join(char for char in value if not unicodedata.combining(char))


def _literal_query(value):
    return "%" + _search_text(value).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _columns(connection, table):
    return {row["name"] for row in connection.execute(f'PRAGMA table_info("{table}")')}


def _scope(connection, shop, table, alias=""):
    shop_id = shop._resolve_shop_id(connection)
    if shop_id is None:
        return "1=1", []
    if "shop_id" not in _columns(connection, table):
        raise ShopDatabaseError("Missing tenant column")
    return f"{alias + '.' if alias else ''}shop_id = ?", [shop_id]


def _product_rows(connection, shop, query="", limit=20, offset=0, low=False, *, min_price_vnd=None, max_price_vnd=None, sort='bestselling'):
    scope, params = _scope(connection, shop, "product", "p")
    columns = _columns(connection, "product")
    image = "p.image_url" if "image_url" in columns else "NULL"
    sold = "p.sold_count" if "sold_count" in columns else "0"
    rating = "p.rating" if "rating" in columns else "0"
    filters = [scope, "p.status IS NOT 'archived'"]
    if query:
        # Literal search; user text never becomes SQL.
        connection.create_function("search_text", 1, _search_text, deterministic=True)
        # Match every term, even when a brand/colour separates the words in the
        # actual name. Literal escaping and seller scope apply to every term.
        for term in query.split():
            filters.append("(search_text(p.name) LIKE ? ESCAPE '\\' OR search_text(p.sku) LIKE ? ESCAPE '\\')")
            params += [_literal_query(term)] * 2
    if min_price_vnd is not None:
        filters.append('p.price >= ?')
        params.append(min_price_vnd)
    if max_price_vnd is not None:
        filters.append('p.price <= ?')
        params.append(max_price_vnd)
    if low:
        filters.append("p.stock <= 5 AND p.status = 'active'")
    where = " AND ".join(filters)
    ordering = 'p.stock ASC, p.id DESC' if low else 'p.id DESC' if sort == 'newest' else 'sold_count DESC, p.id DESC'
    total = connection.execute(f"SELECT COUNT(*) FROM product p WHERE {where}", params).fetchone()[0]
    rows = connection.execute(
        f"""SELECT p.id, p.name, p.sku, p.price AS price_vnd, p.stock, p.status,
                   {image} AS image_url, {sold} AS sold_count, {rating} AS rating
            FROM product p WHERE {where}
            ORDER BY {ordering} LIMIT ? OFFSET ?""",
        [*params, limit, offset],
    ).fetchall()
    return {"items": [dict(row) for row in rows], "total": total, "offset": offset, "limit": limit}


def products(shop: UTEMallRepository, query="", limit=20, offset=0, low=False, *, min_price_vnd=None, max_price_vnd=None, sort='bestselling'):
    try:
        with shop._connect() as connection:
            connection.execute("BEGIN")
            return _product_rows(connection, shop, query, limit, offset, low,
                                 min_price_vnd=min_price_vnd, max_price_vnd=max_price_vnd, sort=sort)
    except sqlite3.Error as error:
        raise ShopDatabaseError("Cannot read products") from error


def orders(shop: UTEMallRepository, status="all", query="", limit=20, offset=0):
    try:
        with shop._connect() as connection:
            connection.execute("BEGIN")
            scope, params = _scope(connection, shop, "order", "o")
            columns = _columns(connection, "order")
            name = "o.shipping_name" if "shipping_name" in columns else "'Khách hàng'"
            extra = ", ".join(f"o.{field}" if field in columns else f"NULL AS {field}" for field in
                              ("payment_method", "payment_status", "shipping_fee", "discount_amount"))
            filters = [scope]
            if query:
                connection.create_function("search_text", 1, _search_text, deterministic=True)
                filters.append(f"(CAST(o.id AS TEXT) = ? OR search_text({name}) LIKE ? ESCAPE '\\')")
                params += [query.lstrip("#"), _literal_query(query)]
            status_counts = {row['status']: row['count'] for row in connection.execute(
                'SELECT o.status,COUNT(*) AS count FROM "order" o WHERE ' + ' AND '.join(filters) + ' GROUP BY o.status', params)}
            if status != "all":
                filters.append("o.status = ?")
                params.append(status)
            where = " AND ".join(filters)
            total = connection.execute(f'SELECT COUNT(*) FROM "order" o WHERE {where}', params).fetchone()[0]
            rows = connection.execute(
                f"""SELECT o.id, {name} AS customer_name, o.total_amount AS total_vnd,
                           o.status, o.created_at, {extra},
                           (SELECT COUNT(*) FROM order_item i WHERE i.order_id=o.id) AS item_count
                    FROM "order" o WHERE {where} ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?""",
                [*params, limit, offset],
            ).fetchall()
            result = [dict(row, items=[], quantity=0) for row in rows]
            if result:
                product_scope, product_params = _scope(connection, shop, "product", "p")
                product_columns = _columns(connection, "product")
                item_columns = _columns(connection, "order_item")
                image = "p.image_url" if "image_url" in product_columns else "NULL"
                variant = "i.variant_title" if "variant_title" in item_columns else "NULL"
                sku = "COALESCE(i.sku, p.sku)" if "sku" in item_columns else "p.sku"
                placeholders = ",".join("?" for _ in result)
                by_id = {row["id"]: row for row in result}
                # Read purchased prices, not today's catalogue price. Product metadata
                # may be missing after deletion; never join a different seller's product.
                for item in connection.execute(
                    f"""SELECT i.id, i.order_id, i.quantity, i.price AS price_vnd,
                               p.name, {sku} AS sku, {variant} AS variant_title, {image} AS image_url
                        FROM order_item i LEFT JOIN product p ON p.id=i.product_id AND {product_scope}
                        WHERE i.order_id IN ({placeholders}) ORDER BY i.id""",
                    [*product_params, *by_id],
                ):
                    order = by_id[item["order_id"]]
                    order["items"].append(dict(item))
                    order["quantity"] += item["quantity"]
            return {"items": result, "total": total, "offset": offset, "limit": limit, "status_counts": status_counts}
    except sqlite3.Error as error:
        raise ShopDatabaseError("Cannot read orders") from error


def _order_counts(connection, shop):
    scope, params = _scope(connection, shop, "order")
    return {row["status"]: row["n"] for row in connection.execute(
        f'SELECT status, COUNT(*) n FROM "order" WHERE {scope} GROUP BY status', params)}


def _tasks(connection, shop, order_counts):
    scope, params = _scope(connection, shop, "product")
    low = connection.execute(
        f"SELECT COUNT(*) FROM product WHERE {scope} AND status='active' AND stock<=5", params).fetchone()[0]
    reviews = 0
    if "seller_reply" in _columns(connection, "review"):
        scope, params = _scope(connection, shop, "product", "p")
        reviews = connection.execute(
            f"SELECT COUNT(*) FROM review r JOIN product p ON p.id=r.product_id WHERE {scope} AND r.seller_reply IS NULL",
            params).fetchone()[0]
    return {"pending_orders": order_counts.get("pending", 0), "packing_orders": order_counts.get("paid", 0),
            "shipping_orders": order_counts.get("shipped", 0), "low_stock_products": low, "unanswered_reviews": reviews}


def tasks(shop: UTEMallRepository):
    """The to-do counters alone, for screens that do not show the dashboard."""
    try:
        with shop._connect() as connection:
            connection.execute("BEGIN")
            return _tasks(connection, shop, _order_counts(connection, shop))
    except sqlite3.Error as error:
        raise ShopDatabaseError("Cannot count shop tasks") from error


def dashboard(shop: UTEMallRepository, days=7, selected_date=None, *, include_units=False,
              calendar_period=None, include_previous_units=False):
    """One tenant, VN calendar days, no orders dated in the future."""
    now = datetime.now(timezone.utc)
    today = now.astimezone(shop.timezone).date()
    end_day = selected_date or today
    start_day = end_day - timedelta(days=days - 1)
    start = datetime.combine(start_day, time.min, tzinfo=shop.timezone).astimezone(timezone.utc)
    end = min(now, datetime.combine(end_day + timedelta(days=1), time.min, tzinfo=shop.timezone).astimezone(timezone.utc))
    previous_start = start - timedelta(days=7 if calendar_period == 'week' else days)
    if calendar_period == 'month':
        previous_month = (start_day - timedelta(days=1)).replace(day=1)
        previous_start = datetime.combine(previous_month, time.min, tzinfo=shop.timezone).astimezone(timezone.utc)
    previous_end = min(start, previous_start + (end - start))
    comparable = previous_end - previous_start == end - start
    try:
        with shop._connect() as connection:
            connection.execute("BEGIN")  # consistent read across dashboard counters
            scope, params = _scope(connection, shop, "order")
            rows = connection.execute(
                f'SELECT total_amount, status, created_at FROM "order" WHERE {scope} AND created_at>=? AND created_at<?',
                [*params, previous_start.replace(tzinfo=None).isoformat(sep=" "), end.replace(tzinfo=None).isoformat(sep=" ")],
            ).fetchall()
            values = {(start_day + timedelta(days=i)).isoformat(): 0 for i in range(days)}
            hourly = {f"{end_day.isoformat()}T{hour:02d}:00": 0 for hour in range(now.astimezone(shop.timezone).hour + 1 if end_day == today else 24)}
            count = cancelled = delivered = previous = previous_count = previous_delivered = 0
            period_status_counts = {status: 0 for status in ("pending", "paid", "shipped", "delivered", "cancelled", "returned")}
            previous_status_counts = dict.fromkeys(period_status_counts, 0)
            for row in rows:
                created = datetime.fromisoformat(row["created_at"]).replace(tzinfo=timezone.utc)
                local_time = created.astimezone(shop.timezone)
                local_date = local_time.date().isoformat()
                valid = row["status"] not in ("cancelled", "returned")
                amount = round(row["total_amount"])
                if local_date in values:
                    period_status_counts[row["status"]] = period_status_counts.get(row["status"], 0) + 1
                    if valid:
                        count += 1
                        values[local_date] += amount
                        if local_date == end_day.isoformat():
                            hourly[local_time.strftime('%Y-%m-%dT%H:00')] += amount
                        if row["status"] == "delivered":
                            delivered += amount
                    else:
                        cancelled += 1
                elif created < previous_end:
                    status = row["status"]
                    previous_status_counts[status] = previous_status_counts.get(status, 0) + 1
                    if valid:
                        previous += amount
                        previous_count += 1
                        if status == "delivered":
                            previous_delivered += amount
            unit_facts = {}
            if include_units:
                order_scope, order_params = _scope(connection, shop, 'order', 'o')
                periods = [('', start, end)]
                if include_previous_units:
                    periods.append(('previous_', previous_start, previous_end))
                for prefix, from_time, to_time in periods:
                    unit_row = connection.execute(
                        f'''SELECT COALESCE(SUM(i.quantity), 0) units, COUNT(DISTINCT o.id) covered
                            FROM "order" o JOIN order_item i ON i.order_id=o.id
                            WHERE {order_scope} AND o.created_at>=? AND o.created_at<?
                              AND o.status NOT IN ('cancelled', 'returned') AND i.quantity>0''',
                        [*order_params, from_time.replace(tzinfo=None).isoformat(sep=' '),
                         to_time.replace(tzinfo=None).isoformat(sep=' ')],
                    ).fetchone()
                    unit_facts[f'{prefix}units_sold'] = unit_row['units']
                    unit_facts[f'{prefix}orders_with_item_quantity'] = unit_row['covered']
            counts = _order_counts(connection, shop)
            product_scope, product_params = _scope(connection, shop, "product")
            product_counts = {row["status"]: row["n"] for row in connection.execute(
                f"SELECT status, COUNT(*) n FROM product WHERE {product_scope} GROUP BY status", product_params,
            )}
            shop_id = shop._resolve_shop_id(connection)
            shop_row = connection.execute("SELECT * FROM shop WHERE id=?", (shop_id,)).fetchone() if shop_id else None
            info = dict(shop_row) if shop_row else {}
            top = _product_rows(connection, shop, limit=5)["items"]
            total = sum(values.values())
            return {
                "shop": {"name": info.get("name", "UTech Official"), "slug": shop.seller_shop_slug or "utech-official",
                         "rating": info.get("rating", 0), "followers": info.get("follower_count", 0),
                         "location": info.get("location", ""), "vacation_mode": bool(info.get("vacation_mode", False))},
                "days": days, "from_date": start_day.isoformat(), "to_date": end_day.isoformat(),
                "selected_date": selected_date.isoformat() if selected_date else None,
                "updated_at": now.isoformat(), "timezone": shop.timezone_name,
                "order_value_vnd": total, "order_count": count, "delivered_value_vnd": delivered,
                "average_order_vnd": round(total / count) if count else 0,
                "cancelled_count": cancelled, "previous_value_vnd": previous, "previous_order_count": previous_count,
                "previous_order_status_counts": previous_status_counts, "previous_delivered_value_vnd": previous_delivered,
                "change_percent": round((total - previous) / previous * 100, 1) if previous and comparable else None,
                "series": [{"date": day, "value": value} for day, value in (hourly if days == 1 else values).items()],
                "order_status_counts": period_status_counts,
                "all_order_status_counts": counts,
                "tasks": _tasks(connection, shop, counts),
                "active_products": product_counts.get("active", 0), "top_products": top,
                "integration_mode": "local_store", **unit_facts,
            }
    except (sqlite3.Error, ValueError) as error:
        raise ShopDatabaseError("Cannot load management dashboard") from error
