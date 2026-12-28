"""Background shop watch, per-seller reading state and phone alerts. Expo is always replaced by a local fake."""
import asyncio
import json
import sqlite3
from datetime import datetime, timedelta

import httpx
import pytest
from sqlalchemy import select

from app.core.config import Settings
from app.models.auth import LoginAttempt, SellerSession
from app.models.notification import PushDevice, SellerNotification
from app.services.notifications import ShopWatcher, push_text, scan, tidy
from test_auth import secured, sign_in  # noqa: F401

PHONE = 'ExponentPushToken[qa-phone-1]'


@pytest.fixture
def shop(secured):
    client, path = secured
    with sqlite3.connect(path) as db:
        columns = {row[1] for row in db.execute('PRAGMA table_info("order")')}
        if 'shop_id' not in columns:
            db.execute('ALTER TABLE "order" ADD COLUMN shop_id INTEGER DEFAULT 1')
        db.execute('CREATE TABLE IF NOT EXISTS review(id INTEGER PRIMARY KEY,product_id INTEGER,rating INTEGER,seller_reply TEXT)')
    return client, path


def headers(client, login='seller'):
    return {'Authorization': 'Bearer ' + sign_in(client, login).json()['data']['token']}


def order(path, order_id, status='pending', shop_id=1, total=250000):
    with sqlite3.connect(path) as db:
        db.execute('INSERT INTO "order"(id,total_amount,status,created_at,shop_id) VALUES(?,?,?,?,?)',
                   (order_id, total, status, datetime.utcnow().isoformat(sep=' '), shop_id))


def run(path, sql, *values):
    with sqlite3.connect(path) as db:
        db.execute(sql, values)


def look(client):
    with client.app.state.session_factory() as session:
        return scan(session, client.app.state.shop_repository)


def feed(client, auth):
    response = client.get('/api/v1/notifications', headers=auth)
    assert response.status_code == 200, response.text
    return response.json()['data']


def test_first_look_is_silent_and_each_order_is_announced_once(shop):
    client, path = shop
    order(path, 901)
    assert look(client) == 0
    order(path, 902)
    order(path, 903, total=100000)
    order(path, 904, status='cancelled')
    order(path, 905, shop_id=2)
    assert look(client) == 1
    assert look(client) == 0
    data = feed(client, headers(client))
    assert data['unread'] == 1
    assert (data['items'][0]['kind'], data['items'][0]['ids'], data['items'][0]['total_vnd']) == ('orders', [902, 903], 350000)
    assert data['items'][0]['created_at'].endswith('Z') and data['items'][0]['read'] is False
    assert data['tasks']['pending_orders'] == client.get('/api/v1/management/dashboard?days=1', headers=headers(client)).json()['data']['tasks']['pending_orders']


def test_stock_is_announced_when_it_runs_low_runs_out_and_again_after_restocking(shop):
    client, path = shop
    with sqlite3.connect(path) as db:
        product, sku = db.execute("SELECT id,sku FROM product WHERE shop_id=1 AND status='active' ORDER BY id LIMIT 1").fetchone()
        db.execute('UPDATE product SET stock=20 WHERE id=?', (product,))
    look(client)

    def stock(value):
        run(path, 'UPDATE product SET stock=? WHERE id=?', value, product)
        return look(client)

    assert stock(4) == 1
    assert stock(3) == 0, 'Still low is not news'
    assert stock(0) == 1
    assert stock(2) == 0, 'A small delivery is not a warning'
    assert stock(30) == 0
    assert stock(5) == 1
    first = feed(client, headers(client))['items'][-1]
    assert first['items'] == [{'sku': sku, 'name': first['items'][0]['name'], 'stock': 4}]


def test_new_listing_with_little_stock_and_a_rebuilt_shop_stay_quiet(shop):
    client, path = shop
    look(client)
    run(path, "INSERT INTO product(id,sku,name,price,category_id,stock,status,shop_id) VALUES(9001,'QA-NEW','Hàng mới',1000,3,2,'active',1)")
    assert look(client) == 0
    run(path, 'DELETE FROM product WHERE id=9001')
    assert look(client) == 0
    order(path, 950)
    assert look(client) == 1


def test_only_low_reviews_without_a_reply_are_announced(shop):
    client, path = shop
    with sqlite3.connect(path) as db:
        product = db.execute('SELECT id FROM product WHERE shop_id=1 ORDER BY id LIMIT 1').fetchone()[0]
    look(client)
    for rating, reply in ((5, None), (1, 'Shop xin lỗi bạn'), (2, None)):
        run(path, 'INSERT INTO review(product_id,rating,seller_reply) VALUES(?,?,?)', product, rating, reply)
    assert look(client) == 1
    row = feed(client, headers(client))['items'][0]
    assert (row['kind'], row['count'], row['items'][0]['rating']) == ('reviews', 1, 2)


def test_reading_is_per_seller_and_never_goes_backwards(shop):
    client, path = shop
    run(path, 'INSERT INTO shop_member VALUES(9,2,1,?)', 'staff')
    look(client)
    for number in (910, 911):
        order(path, number)
        look(client)
    first, second = headers(client), headers(client, 'buyer')
    newest = feed(client, first)['items'][0]['id']
    read = client.post('/api/v1/notifications/read', json={'up_to': newest}, headers=first).json()['data']
    assert read['unread'] == 0 and all(item['read'] for item in read['items'])
    client.post('/api/v1/notifications/read', json={'up_to': 1}, headers=first)
    client.post('/api/v1/notifications/read', json={'up_to': 10_000}, headers=first)
    assert feed(client, first)['unread'] == 0
    assert feed(client, second)['unread'] == 2
    order(path, 912)
    look(client)
    assert feed(client, first)['unread'] == 1, 'Reading ahead must not hide later news'


def test_notifications_need_a_session_and_a_real_phone_token(shop):
    client, _ = shop
    assert client.get('/api/v1/notifications').status_code == 401
    assert client.post('/api/v1/notifications/devices', json={'token': PHONE}).status_code == 401
    auth = headers(client)
    for token in ('https://example.test/hook', 'ExponentPushToken[]', 'ExponentPushToken[a]\n', 'x' * 300):
        assert client.post('/api/v1/notifications/devices', json={'token': token}, headers=auth).status_code == 422, token


class Expo:
    def __init__(self, *answers):
        self.answers, self.requests = list(answers), []

    def __call__(self, request):
        self.requests.append((str(request.url), json.loads(request.content), request.headers.get('authorization')))
        answer = self.answers.pop(0) if self.answers else None
        if isinstance(answer, int):
            return httpx.Response(answer)
        return httpx.Response(200, json={'data': answer if answer is not None else
                                         [{'status': 'ok', 'id': f'ticket-{number}'} for number in range(len(self.requests[-1][1]))]})


def watcher(client, expo, **settings):
    return ShopWatcher(client.app.state.session_factory, client.app.state.shop_repository,
                       Settings(_env_file=None, **settings), transport=httpx.MockTransport(expo))


def register(client, auth, token=PHONE, language='vi'):
    response = client.post('/api/v1/notifications/devices', json={'token': token, 'language': language}, headers=auth)
    assert response.status_code == 201, response.text


def test_phone_gets_one_private_alert_in_its_language(shop):
    client, path = shop
    auth = headers(client)
    register(client, auth, language='en')
    register(client, auth, language='zh')
    expo = Expo()
    loop = watcher(client, expo, expo_access_token='qa-access')
    asyncio.run(loop.round())
    order(path, 920, total=777000)
    asyncio.run(loop.round())
    asyncio.run(loop.round())
    assert len(expo.requests) == 1
    url, messages, authorization = expo.requests[0]
    assert url == 'https://exp.host/--/api/v2/push/send' and authorization == 'Bearer qa-access'
    assert [(item['to'], item['title'], item['data']) for item in messages] == [(PHONE, '1 个新订单待确认', {'kind': 'orders'})]
    assert '777' not in json.dumps(messages) and '920' not in json.dumps(messages)


def test_signed_out_removed_and_moved_phones_get_nothing(shop):
    client, path = shop
    first, second, third = headers(client), headers(client), headers(client)
    register(client, first, 'ExponentPushToken[out]')
    register(client, second, 'ExponentPushToken[off]')
    register(client, second, 'ExponentPushToken[kept]')
    register(client, third, 'ExponentPushToken[old-password]')
    assert client.post('/api/v1/auth/logout', headers=first).status_code == 200
    client.post('/api/v1/notifications/devices/remove', json={'token': 'ExponentPushToken[off]'}, headers=second)
    # Another session cannot switch off somebody else's phone.
    client.post('/api/v1/notifications/devices/remove', json={'token': 'ExponentPushToken[kept]'}, headers=third)
    with client.app.state.session_factory() as session:
        token_hash = session.get(PushDevice, 'ExponentPushToken[old-password]').session_hash
        session.get(SellerSession, token_hash).credential_tag = 'changed'
        session.commit()
    expo = Expo()
    loop = watcher(client, expo)
    asyncio.run(loop.round())
    order(path, 930)
    asyncio.run(loop.round())
    assert [message['to'] for message in expo.requests[0][1]] == ['ExponentPushToken[kept]']


def test_failed_push_is_retried_and_uninstalled_phone_is_forgotten(shop):
    client, path = shop
    register(client, headers(client))
    expo = Expo(503, [{'status': 'error', 'details': {'error': 'DeviceNotRegistered'}}])
    loop = watcher(client, expo)
    asyncio.run(loop.round())
    order(path, 940)
    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(loop.round())
    asyncio.run(loop.round())
    assert len(expo.requests) == 2 and expo.requests[0][1] == expo.requests[1][1]
    with client.app.state.session_factory() as session:
        assert session.scalar(select(PushDevice)) is None
    asyncio.run(loop.round())
    assert len(expo.requests) == 2


def test_receipts_are_checked_later(shop):
    client, path = shop
    register(client, headers(client))
    expo = Expo(None, {'ticket-0': {'status': 'error', 'details': {'error': 'DeviceNotRegistered'}}})
    loop = watcher(client, expo)
    asyncio.run(loop.round())
    order(path, 941)
    asyncio.run(loop.round())
    assert len(expo.requests) == 1
    loop.receipts = {key: (token, at - timedelta(minutes=16)) for key, (token, at) in loop.receipts.items()}
    asyncio.run(loop.round())
    assert expo.requests[1][:2] == ('https://exp.host/--/api/v2/push/getReceipts', {'ids': ['ticket-0']})
    assert not loop.receipts
    with client.app.state.session_factory() as session:
        assert session.scalar(select(PushDevice)) is None


def test_loop_survives_a_missing_shop_and_stops_cleanly(shop):
    client, path = shop
    loop = watcher(client, Expo(), notification_scan_seconds=.01)

    async def live():
        loop.start()
        await asyncio.sleep(.1)
        hidden = path.with_suffix('.away')
        path.rename(hidden)
        await asyncio.sleep(.1)
        assert loop.failing and not loop.task.done()
        hidden.rename(path)
        order(path, 960)
        await asyncio.sleep(.2)
        assert not loop.failing
        await loop.close()

    asyncio.run(live())
    assert feed(client, headers(client))['unread'] == 1


def test_old_rows_are_tidied_but_current_sessions_stay(shop):
    client, path = shop
    auth = headers(client)
    register(client, auth)
    now = datetime.utcnow()
    with client.app.state.session_factory() as session:
        session.add(SellerNotification(shop_slug='utech-official', kind='orders', payload_json='{"count":1}', created_at=now - timedelta(days=31)))
        session.add(SellerSession(token_hash='o' * 64, user_id=1, shop_slug='utech-official', credential_tag='x',
                                  created_at=now - timedelta(days=60), expires_at=now - timedelta(days=53)))
        session.add(LoginAttempt(key='k', started_at=now - timedelta(days=2), count=3))
        session.commit()
        tidy(session)
        assert session.scalar(select(SellerNotification)) is None
        assert session.get(LoginAttempt, 'k') is None and session.get(SellerSession, 'o' * 64) is None
        assert session.get(PushDevice, PHONE)
    assert feed(client, auth)['items'] == []


@pytest.mark.parametrize('language', ['vi', 'en', 'zh', 'hk'])
def test_push_text_covers_every_kind(language):
    for kind, payload in (('orders', {'count': 2}), ('inventory', {'count': 1, 'items': [{'sku': 'A', 'stock': 0}]}),
                          ('inventory', {'count': 2, 'items': [{'sku': 'A', 'stock': 0}, {'sku': 'B', 'stock': 3}]}), ('reviews', {'count': 1})):
        title, body = push_text(kind, payload, language)
        assert str(payload['count']) in title and body
