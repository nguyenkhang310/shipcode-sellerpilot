"""The storefront a buyer would see, reading the same shop file as the seller's app."""
import json
import sqlite3
from contextlib import closing
from datetime import datetime

from .seed import BUYERS, FIRST_BUYER, STREETS

MAX_QUANTITY = 5


class StoreError(Exception):
    """A short English sentence for the buyer."""


def connect(path):
    connection = sqlite3.connect(path, timeout=5, isolation_level=None)
    connection.row_factory = sqlite3.Row
    connection.execute('PRAGMA foreign_keys=ON')
    return connection


def picture(url):
    return f'/store-static/{url.removeprefix("/static/")}' if url and url.startswith('/static/') else None


def catalogue(path):
    with closing(connect(path)) as c:
        rows = c.execute("SELECT p.id,p.name,p.description,p.price,p.stock,p.image_url,p.extra_images,p.rating,p.rating_count,p.sold_count,"
                         "p.sku,p.source,p.created_at,k.name AS category FROM product p LEFT JOIN category k ON k.id=p.category_id "
                         "WHERE p.status='active' ORDER BY p.source='demo',p.id DESC").fetchall()
        reviews = c.execute('SELECT r.product_id,r.rating,r.comment,r.seller_reply,u.username FROM review r JOIN user u ON u.id=r.user_id ORDER BY r.created_at DESC').fetchall()
    def images(row):
        try:
            extra = json.loads(row['extra_images'] or '[]')
        except ValueError:
            extra = []
        urls = dict.fromkeys([row['image_url'], *(extra if isinstance(extra, list) else [])])
        return [found for found in map(picture, urls) if found]
    return [{'id': row['id'], 'name': row['name'], 'description': row['description'], 'price': row['price'], 'stock': row['stock'] or 0,
             'images': images(row), 'rating': row['rating'], 'ratings': row['rating_count'] or 0, 'sold': row['sold_count'] or 0,
             'sku': row['sku'], 'category': row['category'], 'new': row['source'] != 'demo',
             'reviews': [{'stars': r['rating'], 'text': r['comment'], 'reply': r['seller_reply'], 'buyer': r['username']}
                         for r in reviews if r['product_id'] == row['id']][:3]} for row in rows]


def buy(path, items, now=None):
    """Place one order as a made-up buyer. Stock and order change together or not at all."""
    wanted = {}
    for item in items:
        wanted[item['product_id']] = wanted.get(item['product_id'], 0) + item['quantity']
    if not wanted or any(not 1 <= count <= MAX_QUANTITY for count in wanted.values()):
        raise StoreError(f'Choose between 1 and {MAX_QUANTITY} of each item.')
    with closing(connect(path)) as c:
        c.execute('BEGIN IMMEDIATE')
        try:
            lines = []
            for product_id, count in wanted.items():
                row = c.execute("SELECT id,name,price,stock,sku FROM product WHERE id=? AND status='active'", (product_id,)).fetchone()
                if row is None:
                    raise StoreError('This product is no longer on sale.')
                if c.execute("UPDATE product SET stock=stock-? WHERE id=? AND stock>=?", (count, product_id, count)).rowcount != 1:
                    raise StoreError(f'Only {row["stock"]} left of {row["name"]}.' if row['stock'] else f'{row["name"]} is sold out.')
                variant = c.execute('SELECT id,title FROM product_variant WHERE product_id=? AND is_active=1 ORDER BY id LIMIT 1', (product_id,)).fetchone()
                if variant:
                    c.execute('UPDATE product_variant SET stock=MAX(0,stock-?) WHERE id=?', (count, variant['id']))
                lines.append((row, count, variant))
            last = c.execute('SELECT COALESCE(MAX(id),1000) FROM "order"').fetchone()[0]
            buyer = last % len(BUYERS)
            total = sum(row['price'] * count for row, count, _ in lines)
            order = c.execute('INSERT INTO "order" (shop_id,user_id,total_amount,status,created_at,shipping_name,shipping_phone,shipping_address,note,'
                              "payment_method,payment_status) VALUES (1,?,?,'pending',?,?,?,?,'Placed in the demo store','COD','unpaid')",
                              (FIRST_BUYER + buyer, total, str(now or datetime.utcnow()), BUYERS[buyer], f'0900 000 {100 + last % 900}',
                               f'{STREETS[last % len(STREETS)]}, District {1 + last % 7}')).lastrowid
            c.executemany('INSERT INTO order_item (order_id,product_id,variant_id,quantity,price,sku,variant_title) VALUES (?,?,?,?,?,?,?)',
                          [(order, row['id'], variant and variant['id'], count, row['price'], row['sku'], variant and variant['title'])
                           for row, count, variant in lines])
            c.execute('COMMIT')
        except BaseException:
            c.execute('ROLLBACK')
            raise
    return {'order_id': order, 'total': total, 'buyer': BUYERS[buyer]}

