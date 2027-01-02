"""A made-up shop: eight products, two months of orders, buyers who do not exist.

Everything is generated here. Nothing is read from the team's shop or from a real seller.
Dates follow the clock, so "today" always has orders waiting when a visitor arrives.
"""
import random
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

SCHEMA = Path(__file__).with_name('schema.sql').read_text(encoding='utf-8')
SHOP_SLUG, SHOP_NAME, SELLER = 'utech-official', 'UTech Official', 'Alex'
SELLER_ID, FIRST_BUYER = 1, 2
CATEGORIES = [(1, 'Home & Living', 'home-living'), (2, 'Audio & Accessories', 'audio-accessories'),
              (3, 'Computers & Desk', 'computers-desk'), (4, 'Bags & Travel', 'bags-travel'),
              (5, 'Fashion & Watches', 'fashion-watches')]
# id, name, sku, price, stock, picture, rating, ratings, sold, category, description
PRODUCTS = [
    (1, 'Trail Steel Bottle 750 ml', 'TRAIL-750', 390000, 64, 'bottle', 4.8, 212, 1840, 1, 'Keeps drinks cold for a full day out. Powder-coated steel, carry loop, leak-proof lid.'),
    (2, 'Stoneware Mug', 'MUG-STONE', 220000, 4, 'mug', 4.9, 148, 1265, 1, 'Hand-glazed stoneware with a comfortable handle. Holds 350 ml.'),
    (3, 'Halo Desk Lamp', 'LAMP-HALO', 890000, 18, 'lamp', 4.7, 96, 640, 1, 'Soft, warm light for late work and early mornings.'),
    (4, 'Aura Wireless Headphones', 'AURA-H1', 2490000, 3, 'headphones', 4.9, 331, 2210, 2, 'Over-ear comfort and a clear, balanced sound.'),
    (5, 'Drift Portable Speaker', 'DRIFT-S2', 1290000, 27, 'speaker', 4.6, 87, 730, 2, 'A small speaker with a big, warm sound.'),
    (6, 'Ember Scented Candle', 'EMBER-01', 320000, 0, 'candle', 4.8, 174, 1530, 1, 'Amber, cedar and a slow, clean burn.'),
    (7, 'Keystone Keyboard 75', 'KEY-75', 1690000, 22, 'keyboard', 4.7, 119, 905, 3, 'A quiet, compact keyboard for every desk.'),
    (8, 'Field Backpack 18 L', 'FIELD-18', 1150000, 41, 'backpack', 4.8, 203, 1375, 4, 'Everyday canvas with room for a laptop and a jacket.'),
]
WEIGHTS = [20, 18, 9, 22, 11, 14, 9, 13]
BUYERS = ('Emma Carter,Noah Bennett,Olivia Tran,Liam Foster,Ava Nguyen,Ethan Brooks,Mia Lawson,Lucas Pham,'
          'Sophie Reed,Henry Cole,Grace Le,Owen Hayes,Chloe Martin,Daniel Vo,Ruby Ellis,Jack Turner').split(',')
STREETS = ('12 Riverside Walk,48 Garden Street,7 Lotus Lane,156 Market Road,23 Harbour View,81 Maple Avenue,'
           '5 Sunrise Court,64 Opera Square').split(',')
# product, stars, hours ago, comment, seller reply
REVIEWS = [
    (4, 2, 5, 'Great sound, but the left cushion arrived loose.', None),
    (2, 5, 10, 'Even nicer in person. Buying two more.', None),
    (8, 5, 15, 'Survived a week of rain. Love it.', None),
    (6, 1, 30, 'The glass was cracked when it arrived.', None),
    (1, 5, 52, 'Ice was still there after ten hours.', 'Thank you! Enjoy the summer with it.'),
    (7, 4, 75, 'Lovely keys. I would like a longer cable.', None),
    (3, 5, 98, 'Perfect light for reading at night.', 'So glad it suits your evenings.'),
    (5, 4, 120, 'Small, loud and easy to carry.', None),
    (4, 5, 150, 'The best headphones I have owned.', 'Thank you for the kind words!'),
    (1, 4, 190, 'Good bottle. The colour is a bit darker than the photo.', None),
    (8, 4, 230, 'Fits my laptop with room to spare.', 'Happy travels!'),
    (2, 5, 260, 'My morning coffee has a new home.', 'That made our day.'),
]


def fill(path, *, password_hash, now=None, zone='Asia/Ho_Chi_Minh'):
    """Create the sample shop at `path`. `now` is naive UTC, like every date in the shop."""
    rnd = random.Random(20)
    now = now or datetime.utcnow()
    offset = datetime.now(ZoneInfo(zone)).utcoffset()
    day = (now + offset).replace(hour=0, minute=0, second=0, microsecond=0) - offset  # local midnight, in UTC
    connection = sqlite3.connect(path)
    with connection as c:
        c.executescript(SCHEMA)
        c.execute("INSERT INTO shop (id,slug,name,description,location,category_label,rating,follower_count,response_rate,is_verified,"
                  "is_sellerpilot,status,created_at,shipping_address,phone,contact_email,vacation_mode) VALUES (1,?,?,?,?,?,4.8,12480,97,1,1,"
                  "'active',?,'Sample warehouse, Ho Chi Minh City','0900 000 001','shop@example.test',0)",
                  (SHOP_SLUG, SHOP_NAME, 'A sample shop for trying SellerPilot.', 'Ho Chi Minh City', 'Home & Tech', str(now - timedelta(days=400))))
        c.execute('INSERT INTO user (id,username,email,password_hash,role) VALUES (1,?,?,?,?)', (SELLER, 'alex@example.test', password_hash, 'seller'))
        c.execute("INSERT INTO shop_member (shop_id,user_id,role) VALUES (1,1,'owner')")
        c.executemany("INSERT INTO user (id,username,email,password_hash,role) VALUES (?,?,?,'!','user')",
                      [(FIRST_BUYER + i, name, f'buyer{i + 1}@example.test') for i, name in enumerate(BUYERS)])
        c.executemany('INSERT INTO category (id,name,slug,display_order) VALUES (?,?,?,?)', [(*row, row[0]) for row in CATEGORIES])
        for i, name, sku, price, stock, picture, rating, ratings, sold, category, text in PRODUCTS:
            c.execute("INSERT INTO product (id,name,description,price,category_id,stock,sku,slug,source,currency,rating,rating_count,status,shop_id,"
                      "sold_count,historical_sold_count,location,is_featured,is_new,is_on_sale,image_url,created_at) VALUES "
                      "(?,?,?,?,?,?,?,?,'demo','VND',?,?,'active',1,?,?,'Ho Chi Minh City',0,0,0,?,?)",
                      (i, name, text, price, category, stock, sku, sku.lower(), rating, ratings, sold, sold, f'/static/catalog/{picture}.jpg',
                       str(now - timedelta(days=200 - i))))
            c.execute('INSERT INTO product_variant (product_id,sku,title,price,stock,is_active) VALUES (?,?,?,?,?,1)', (i, sku, 'Standard', price, stock))
        stamps = []
        for back in range(62, 0, -1):
            date = day - timedelta(days=back)
            count = round(11 + (62 - back) * .17 + [0, 1, 2, 1, 4, 7, 5][(date + offset).weekday()] + rnd.uniform(-2, 2))
            stamps += [(back, date + timedelta(hours=min(23.9, max(6.5, rnd.gauss(15.5, 4.2)))), None) for _ in range(count)]
        # Twelve orders since midnight; the last seven still wait for the seller.
        so_far = now - day
        states = ['delivered', 'shipped', 'paid', 'shipped', 'paid'] + ['pending'] * 7
        stamps += [(0, day + so_far * ((i + .6) / 12.8), state) for i, state in enumerate(states)]
        for i, (back, at, state) in enumerate(sorted(stamps, key=lambda row: row[1]), 1):
            first = PRODUCTS[rnd.choices(range(8), WEIGHTS)[0]]
            lines = [(first, 2 if first[3] < 400000 and rnd.random() < .45 else 1)]
            draw = rnd.random()
            if state is None and back < 3:
                state = 'shipped' if draw < .6 else 'paid' if draw < .78 else 'delivered' if draw < .95 else 'cancelled'
            elif state is None:
                state = 'delivered' if draw < .94 else 'cancelled' if draw < .98 else 'returned'
            if rnd.random() < .28:
                other = PRODUCTS[rnd.choices(range(8), WEIGHTS)[0]]
                if other != first:
                    lines.append((other, 1))
            buyer = rnd.randrange(len(BUYERS))
            c.execute('INSERT INTO "order" (id,shop_id,user_id,total_amount,status,created_at,shipping_name,shipping_phone,shipping_address,note,'
                      "payment_method,payment_status) VALUES (?,1,?,?,?,?,?,?,?,'',?,?)",
                      (1000 + i, FIRST_BUYER + buyer, sum(p[3] * n for p, n in lines), state, str(at), BUYERS[buyer], f'0900 000 {100 + i % 900}',
                       f'{rnd.choice(STREETS)}, District {rnd.randint(1, 7)}', 'COD' if rnd.random() < .5 else 'BANK_TRANSFER',
                       'paid' if state in ('delivered', 'paid') else 'unpaid'))
            c.executemany('INSERT INTO order_item (order_id,product_id,quantity,price,sku,variant_title) VALUES (?,?,?,?,?,?)',
                          [(1000 + i, p[0], n, p[3], p[2], 'Standard') for p, n in lines])
        c.executemany('INSERT INTO review (product_id,user_id,rating,comment,created_at,seller_reply,replied_at) VALUES (?,?,?,?,?,?,?)',
                      [(product, FIRST_BUYER + i, stars, text, str(now - timedelta(hours=ago)), reply,
                        str(now - timedelta(hours=ago - 2)) if reply else None) for i, (product, stars, ago, text, reply) in enumerate(REVIEWS)])
    connection.close()
