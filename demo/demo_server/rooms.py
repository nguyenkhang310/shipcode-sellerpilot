"""One private copy of SellerPilot per visitor: its own shop, its own history, its own uploads.

Every room runs the same application the team ships (`app.main.create_app`) on its own files,
so nothing a visitor types, uploads or sells can be seen by anyone else. A room is deleted
when nobody has used it for a while.
"""
import asyncio
import logging
import secrets
import shutil
import tempfile
import time
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import delete
from werkzeug.security import generate_password_hash

from app.ai.factory import create_provider
from app.ai.key_pool import GeminiKeyPool, gemini_credentials
from app.core.config import Settings
from app.main import create_app
from app.models.auth import SellerSession
from app.scripts.migrate import migrate
from app.services.auth import hash_token
from app.services.notifications import scan

from .seed import SELLER_ID, SHOP_SLUG, fill

logger = logging.getLogger(__name__)
IDLE_SECONDS = 45 * 60
MAX_ROOMS = 60


class Full(Exception):
    """Every room is in use."""


class Room:
    def __init__(self, code, folder, app, context, tag):
        self.code, self.folder, self.app, self.context, self.tag = code, folder, app, context, tag
        self.used_at, self.busy = time.monotonic(), 0

    @property
    def shop(self):
        return self.folder / 'shop.sqlite'

    def token(self):
        """Sign the visitor in as the sample seller. No password exists for this account."""
        value, now = secrets.token_urlsafe(32), datetime.utcnow()
        with self.app.state.session_factory() as session:
            session.execute(delete(SellerSession).where(SellerSession.expires_at < now))
            session.add(SellerSession(token_hash=hash_token(value), user_id=SELLER_ID, shop_slug=SHOP_SLUG, credential_tag=self.tag,
                                      created_at=now, expires_at=now + timedelta(hours=12)))
            session.commit()
        return value

    def notice(self):
        with self.app.state.session_factory() as session:
            scan(session, self.app.state.shop_repository)


class Rooms:
    def __init__(self, settings=None):
        self.base = (settings or Settings()).model_copy(update={'ai_provider': 'gemini', 'demo_mode': False, 'seller_shop_slug': SHOP_SLUG,
                                                                'notification_scan_seconds': 8})
        self.rooms, self.opening = {}, {}

    async def start(self):
        self.root = Path(tempfile.mkdtemp(prefix='sellerpilot-demo-'))
        self.password_hash = generate_password_hash(secrets.token_urlsafe(32))
        self.blank = self.root / 'blank.db'
        await asyncio.to_thread(migrate, f'sqlite:///{self.blank}')
        # One pool of AI connections for every room, so a busy key rests for everybody.
        self.provider_context = create_provider(self.base)
        self.provider = await self.provider_context.__aenter__()
        self.live_keys = GeminiKeyPool(gemini_credentials(self.base), rpm=None)
        self.janitor = asyncio.create_task(self.tidy())

    async def stop(self):
        self.janitor.cancel()
        await asyncio.gather(self.janitor, *(self.close(code) for code in list(self.rooms)), return_exceptions=True)
        await self.provider_context.__aexit__(None, None, None)
        shutil.rmtree(self.root, ignore_errors=True)

    def find(self, code):
        room = self.rooms.get(code) if code else None
        if room:
            room.used_at = time.monotonic()
        return room

    def _build(self, folder, origin):
        folder.mkdir()
        fill(folder / 'shop.sqlite', password_hash=self.password_hash)
        shutil.copyfile(self.blank, folder / 'app.db')
        return create_app(self.base.model_copy(update={
            'database_url': f'sqlite:///{folder / "app.db"}', 'shop_database_path': folder / 'shop.sqlite',
            'shop_static_dir': folder / 'static', 'shop_product_upload_dir': folder / 'static/uploads/sellerpilot',
            'cors_origins': [origin]}))

    async def open(self, origin, code=None):
        """Create a room. `code` keeps the same address when a visitor starts over."""
        if code in self.opening:
            return await asyncio.shield(self.opening[code])
        if len(self.rooms) + len(self.opening) >= MAX_ROOMS:
            idle = min((room for room in self.rooms.values() if not room.busy), key=lambda room: room.used_at, default=None)
            if idle is None or time.monotonic() - idle.used_at < 120:
                raise Full
            await self.close(idle.code)
        code = code or secrets.token_urlsafe(9)
        task = self.opening[code] = asyncio.create_task(self._open(code, origin))
        try:
            return await asyncio.shield(task)
        finally:
            self.opening.pop(code, None)

    async def _open(self, code, origin):
        folder = self.root / secrets.token_hex(8)
        try:
            application = await asyncio.to_thread(self._build, folder, origin)
            context = application.router.lifespan_context(application)
            await context.__aenter__()
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        application.state.ai_provider = self.provider
        application.state.live_gemini_keys = self.live_keys
        room = self.rooms[code] = Room(code, folder, application, context, hash_token(self.password_hash))
        return room

    async def close(self, code):
        room = self.rooms.pop(code, None)
        if room is None:
            return
        try:
            await room.context.__aexit__(None, None, None)
        except Exception as error:
            logger.warning('A demo room closed with %s', type(error).__name__)
        await asyncio.to_thread(shutil.rmtree, room.folder, True)

    async def restart(self, room, origin):
        await self.close(room.code)
        return await self.open(origin, room.code)

    async def tidy(self):
        while True:
            await asyncio.sleep(60)
            for room in list(self.rooms.values()):
                if not room.busy and time.monotonic() - room.used_at > IDLE_SECONDS:
                    await self.close(room.code)
