"""Watch the shop in the background and tell the seller what just changed.

The scan only reads the shop. New orders, stock that ran low and 1-2 star
reviews become rows in the app's own database; phones are told through Expo.
"""
import asyncio
import json
import logging
import sqlite3
from datetime import datetime, timedelta
from functools import wraps

import httpx
from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.ai.chinese import traditional
from app.integrations.management import _columns, _scope
from app.integrations.ute_mall import ShopDatabaseError
from app.models.auth import LoginAttempt, SellerSession
from app.models.notification import NotificationReader, PushDevice, SellerNotification, ShopWatch
from app.services.auth import check_record

logger = logging.getLogger(__name__)

KEEP_DAYS = 30
PUSH_WINDOW = timedelta(minutes=10)
MAX_DEVICES = 10
EXPO_SEND = 'https://exp.host/--/api/v2/push/send'
EXPO_RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts'


def _read_shop(shop, seen):
    """Return (state to remember, changes since `seen`). The first look only remembers."""
    try:
        with shop._connect() as connection:
            connection.execute('BEGIN')
            scope, params = _scope(connection, shop, 'order')
            last_order = connection.execute(f'SELECT COALESCE(MAX(id),0) FROM "order" WHERE {scope}', params).fetchone()[0]
            product_scope, product_params = _scope(connection, shop, 'product')
            last_product = connection.execute(f'SELECT COALESCE(MAX(id),0) FROM product WHERE {product_scope}', product_params).fetchone()[0]
            low = connection.execute(f"SELECT id,sku,name,stock FROM product WHERE {product_scope} AND status='active' AND stock<=5"
                                     ' ORDER BY stock,id', product_params).fetchall()
            # Imported or very old review tables may lack these columns.
            rated = {'rating', 'seller_reply'} <= _columns(connection, 'review')
            review_scope, review_params = _scope(connection, shop, 'product', 'p')
            reviews = f'FROM review r JOIN product p ON p.id=r.product_id WHERE {review_scope}'
            last_review = connection.execute(f'SELECT COALESCE(MAX(r.id),0) {reviews}', review_params).fetchone()[0] if rated else 0
            state = {'order': last_order, 'product': last_product, 'review': last_review,
                     'low': {str(row['id']): row['stock'] <= 0 for row in low}}
            # Smaller IDs mean another or a rebuilt database: start again without announcing its history.
            if seen is None or any(state[key] < seen[key] for key in ('order', 'product', 'review')):
                return state, []
            found = []
            orders = connection.execute(f'SELECT id,total_amount FROM "order" WHERE {scope} AND id>? AND id<=? AND status=\'pending\' ORDER BY id',
                                        [*params, seen['order'], last_order]).fetchall()
            if orders:
                found.append(('orders', {'count': len(orders), 'ids': [row['id'] for row in orders[:10]],
                                         'total_vnd': round(sum(row['total_amount'] for row in orders))}))
            # A product listed since the last look was given that stock by the seller just now.
            short = [row for row in low if row['id'] <= seen['product']
                     and (str(row['id']) not in seen['low'] or row['stock'] <= 0 and not seen['low'][str(row['id'])])]
            if short:
                found.append(('inventory', {'count': len(short), 'items': [
                    {'sku': row['sku'], 'name': row['name'], 'stock': row['stock']} for row in short[:3]]}))
            if rated:
                bad = connection.execute(f'SELECT p.name,r.rating {reviews} AND r.id>? AND r.id<=? AND r.rating<=2 AND r.seller_reply IS NULL ORDER BY r.id',
                                         [*review_params, seen['review'], last_review]).fetchall()
                if bad:
                    found.append(('reviews', {'count': len(bad), 'items': [{'name': row['name'], 'rating': row['rating']} for row in bad[:3]]}))
            return state, found
    except sqlite3.Error as error:
        raise ShopDatabaseError('Cannot watch the shop') from error


def scan(session, shop, *, now=None):
    """Record what changed since the previous scan. Safe to repeat: each change is stored once."""
    now = now or datetime.utcnow()
    slug = shop.seller_shop_slug or 'local'
    # Two API processes must not both announce the same order.
    if session.bind.dialect.name == 'sqlite':
        session.execute(text('BEGIN IMMEDIATE'))
    watch = session.get(ShopWatch, slug)
    state, found = _read_shop(shop, json.loads(watch.state_json) if watch else None)
    for kind, payload in found:
        session.add(SellerNotification(shop_slug=slug, kind=kind, payload_json=json.dumps(payload, ensure_ascii=False), created_at=now))
    if watch is None:
        session.add(ShopWatch(shop_slug=slug, state_json=json.dumps(state), checked_at=now))
    else:
        watch.state_json, watch.checked_at = json.dumps(state), now
    session.commit()
    return len(found)


def tidy(session, *, now=None):
    """Forget what nobody can use any more. Phones go with their session."""
    now = now or datetime.utcnow()
    old = now - timedelta(days=KEEP_DAYS)
    session.execute(delete(SellerNotification).where(SellerNotification.created_at < old))
    session.execute(delete(PushDevice).where(PushDevice.session_hash.in_(select(SellerSession.token_hash).where(
        or_(SellerSession.revoked_at.is_not(None), SellerSession.expires_at < now)))))
    session.execute(delete(SellerSession).where(or_(SellerSession.revoked_at < old, SellerSession.expires_at < old)))
    session.execute(delete(LoginAttempt).where(LoginAttempt.started_at < now - timedelta(days=1)))
    session.commit()


def listing(session, shop, user_id, limit=30):
    slug = shop.seller_shop_slug or 'local'
    rows = session.scalars(select(SellerNotification).where(SellerNotification.shop_slug == slug)
                           .order_by(SellerNotification.id.desc()).limit(limit)).all()
    reader = session.get(NotificationReader, (slug, user_id))
    read = reader.last_read_id if reader else 0
    unread = session.scalar(select(func.count()).select_from(SellerNotification)
                            .where(SellerNotification.shop_slug == slug, SellerNotification.id > read))
    return {'items': [{'id': row.id, 'kind': row.kind, **json.loads(row.payload_json),
                       'created_at': row.created_at.isoformat() + 'Z', 'read': row.id <= read} for row in rows],
            'unread': unread}


def _once_more(write):
    """Two devices can create the same row at the same moment; the second one then updates it."""
    @wraps(write)
    def attempt(session, *args):
        try:
            return write(session, *args)
        except IntegrityError:
            session.rollback()
            return write(session, *args)
    return attempt


@_once_more
def mark_read(session, shop, user_id, up_to):
    slug = shop.seller_shop_slug or 'local'
    newest = session.scalar(select(func.max(SellerNotification.id)).where(SellerNotification.shop_slug == slug)) or 0
    reader = session.get(NotificationReader, (slug, user_id))
    if reader is None:
        reader = NotificationReader(shop_slug=slug, user_id=user_id, last_read_id=0)
        session.add(reader)
    # A slow request for an older list must not mark newer rows unread again.
    reader.last_read_id = max(reader.last_read_id, min(up_to, newest))
    session.commit()


@_once_more
def register_device(session, record, token, language):
    device = session.get(PushDevice, token)
    if device is None:
        device = PushDevice(token=token, created_at=datetime.utcnow())
        session.add(device)
    # The phone follows whoever signed in on it last.
    device.session_hash, device.language = record.token_hash, language
    session.flush()
    for extra in session.scalars(select(PushDevice).where(PushDevice.session_hash == record.token_hash)
                                 .order_by(PushDevice.created_at.desc()).offset(MAX_DEVICES)):
        session.delete(extra)
    session.commit()


def remove_device(session, record, token):
    session.execute(delete(PushDevice).where(PushDevice.token == token, PushDevice.session_hash == record.token_hash))
    session.commit()


def push_text(kind, payload, language):
    """Lock screens are public: say what to do, never who bought or what they paid."""
    if language == 'hk':
        return tuple(traditional(line) for line in push_text(kind, payload, 'zh'))
    count = payload['count']
    if kind == 'orders':
        return {'vi': (f'{count} đơn mới chờ xác nhận', 'Mở SellerPilot để xem và xác nhận.'),
                'en': (f'{count} new order{"s" if count != 1 else ""} to confirm', 'Open SellerPilot to review and confirm.'),
                'zh': (f'{count} 个新订单待确认', '打开 SellerPilot 查看并确认。')}[language]
    if kind == 'inventory':
        names = ', '.join(item['sku'] for item in payload['items'])
        if all(item['stock'] <= 0 for item in payload['items']):
            title = {'vi': f'{count} sản phẩm vừa hết hàng', 'en': f'{count} product{"s" if count != 1 else ""} just sold out', 'zh': f'{count} 件商品刚售罄'}
        else:
            title = {'vi': f'{count} sản phẩm sắp hết', 'en': f'{count} product{"s" if count != 1 else ""} running low', 'zh': f'{count} 件商品库存不足'}
        return title[language], names
    return {'vi': (f'{count} đánh giá 1–2 sao mới', 'Trả lời sớm để giữ khách.'),
            'en': (f'{count} new 1–2 star review{"s" if count != 1 else ""}', 'Reply early to keep the customer.'),
            'zh': (f'{count} 条新的 1–2 星评价', '尽早回复，留住顾客。')}[language]


class ShopWatcher:
    """One background loop per API process. A failed round is retried on the next one."""

    def __init__(self, session_factory, shop, settings, *, transport=None):
        self.sessions, self.shop, self.settings = session_factory, shop, settings
        self.transport = transport
        self.receipts = {}
        self.tidied = datetime.min
        self.failing = False
        self.task = None

    def start(self):
        if self.settings.notification_scan_seconds > 0:
            self.task = asyncio.create_task(self._run())

    async def close(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    async def _run(self):
        while True:
            await asyncio.sleep(self.settings.notification_scan_seconds)
            try:
                await self.round()
                self.failing = False
            except (ShopDatabaseError, SQLAlchemyError, httpx.HTTPError) as error:
                # Say it once, not every fifteen seconds while the shop is closed.
                if not self.failing:
                    logger.warning('Shop watch paused: %s', type(error).__name__)
                self.failing = True
            except Exception as error:
                logger.error('Shop watch failed: %s', type(error).__name__)

    async def round(self):
        await asyncio.to_thread(self._scan)
        messages, sent = await asyncio.to_thread(self._pending)
        if messages:
            await self._send(messages, sent)
        await self._check_receipts()

    def _scan(self):
        with self.sessions() as session:
            scan(session, self.shop)
            if datetime.utcnow() - self.tidied > timedelta(hours=1):
                tidy(session)
                self.tidied = datetime.utcnow()

    def _pending(self):
        """Messages for phones whose session still opens this shop."""
        now = datetime.utcnow()
        slug = self.shop.seller_shop_slug or 'local'
        with self.sessions() as session:
            rows = session.scalars(select(SellerNotification).where(
                SellerNotification.shop_slug == slug, SellerNotification.pushed_at.is_(None),
                SellerNotification.created_at > now - PUSH_WINDOW).order_by(SellerNotification.id)).all()
            if not rows:
                return [], []
            phones = []
            for device, record in session.execute(select(PushDevice, SellerSession).join(
                    SellerSession, SellerSession.token_hash == PushDevice.session_hash)):
                try:
                    check_record(self.shop, record)
                except HTTPException:
                    continue
                phones.append(device)
            messages = []
            for row in rows:
                for phone in phones:
                    if phone.created_at <= row.created_at:
                        title, body = push_text(row.kind, json.loads(row.payload_json), phone.language)
                        messages.append({'to': phone.token, 'title': title, 'body': body, 'sound': 'default',
                                         'priority': 'high', 'channelId': 'shop', 'data': {'kind': row.kind}})
            return messages, [row.id for row in rows]

    async def _post(self, url, payload):
        headers = {'Accept': 'application/json'}
        if secret := self.settings.expo_access_token.get_secret_value():
            headers['Authorization'] = 'Bearer ' + secret
        async with httpx.AsyncClient(timeout=10, follow_redirects=False, transport=self.transport) as client:
            response = await client.post(url, json=payload, headers=headers)
        if response.status_code == 429 or response.status_code >= 500:
            response.raise_for_status()
        if response.status_code != 200:
            # Asking again with the same content would be refused again.
            logger.error('Expo push refused the request: HTTP %s', response.status_code)
            return None
        return response.json().get('data')

    async def _send(self, messages, notification_ids):
        gone = []
        for start in range(0, len(messages), 100):
            part = messages[start:start + 100]
            tickets = await self._post(EXPO_SEND, part)
            for message, ticket in zip(part, tickets or []):
                if ticket.get('status') == 'ok':
                    self.receipts[ticket['id']] = (message['to'], datetime.utcnow())
                elif (ticket.get('details') or {}).get('error') == 'DeviceNotRegistered':
                    gone.append(message['to'])
                else:
                    logger.warning('Expo push ticket: %s', (ticket.get('details') or {}).get('error', 'unknown'))
        await asyncio.to_thread(self._finish, notification_ids, gone)

    async def _check_receipts(self):
        """Apple and Google report uninstalled apps only some minutes later."""
        due = [key for key, (_, at) in self.receipts.items() if datetime.utcnow() - at > timedelta(minutes=15)][:300]
        if not due:
            return
        answers = await self._post(EXPO_RECEIPTS, {'ids': due}) or {}
        gone = [self.receipts[key][0] for key in due
                if ((answers.get(key) or {}).get('details') or {}).get('error') == 'DeviceNotRegistered']
        for key in due:
            self.receipts.pop(key, None)
        if gone:
            await asyncio.to_thread(self._finish, [], gone)

    def _finish(self, notification_ids, gone):
        with self.sessions() as session:
            for row in session.scalars(select(SellerNotification).where(SellerNotification.id.in_(notification_ids))):
                row.pushed_at = datetime.utcnow()
            if gone:
                session.execute(delete(PushDevice).where(PushDevice.token.in_(gone)))
            session.commit()
