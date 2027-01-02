"""One address for the whole demo: the portal, the real app, its API, Live and a small store."""
import asyncio
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from http.cookies import CookieError, SimpleCookie
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers

from app.services.ai.guardrails import redact_sensitive_pii, detect_prompt_injection

from . import store
from .limits import ALLOWED, LIVE_AT_ONCE, LIVE_SESSION_SECONDS, MAX_UPLOAD, MESSAGES, Limits, ai_cost
from .rooms import Full, Rooms

logger = logging.getLogger(__name__)
HERE = Path(__file__).resolve().parent
APP_DIR = Path(os.environ.get('DEMO_APP_DIR', HERE.parent / 'dist/app'))
WEB_DIR = Path(os.environ.get('DEMO_WEB_DIR', HERE.parent / 'dist/web'))
COOKIE = 'sellerpilot_demo'
# Signing in with a password and linking a browser are not part of the public demo.
CLOSED = ('/api/v1/auth/login', '/api/v1/browser-connector')
SECURITY = {
    'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
                               "img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' wss: data: blob:; "
                               "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
}
# The visitor reads English first, and the phone in the portal has a status bar and a home bar.
BOOT = ("<script>try{localStorage.getItem('sellerpilot.language')||localStorage.setItem('sellerpilot.language','en');"
        "localStorage.getItem('sellerpilot.theme')||localStorage.setItem('sellerpilot.theme','light')}catch(e){}</script>")


def room_code(headers):
    try:
        cookie = SimpleCookie(headers.get('cookie', ''))
    except CookieError:
        return None
    return cookie[COOKIE].value if COOKIE in cookie else None


def secure(headers, scheme):
    return (headers.get('x-forwarded-proto') or scheme).split(',')[0].strip() in ('https', 'wss')


def origin_of(headers, scheme):
    return f"{'https' if secure(headers, scheme) else 'http'}://{headers.get('host', 'localhost')}"


def address(request):
    """The visitor's address as the host's own proxy saw it: the last hop, never what the visitor claims."""
    chain = [part.strip() for part in request.headers.get('x-forwarded-for', '').split(',') if part.strip()]
    return chain[-1] if chain else request.client.host if request.client else 'unknown'


def problem(status, code, message):
    return JSONResponse({'detail': {'code': code, 'message': message}}, status, headers={'Cache-Control': 'no-store'})


class Line(BaseModel):
    product_id: int
    quantity: int = Field(ge=1, le=store.MAX_QUANTITY)


class Basket(BaseModel):
    items: list[Line] = Field(min_length=1, max_length=12)


class Words(BaseModel):
    text: str = Field(max_length=600)


class Demo:
    """Sends `/api/v1` and shop pictures to the visitor's own room and everything else to the portal."""

    def __init__(self, rooms=None, limits=None):
        self.rooms, self.limits = rooms or Rooms(), limits or Limits()
        self.portal = self.build_portal()

    async def __call__(self, scope, receive, send):
        path = scope.get('path', '')
        if scope['type'] == 'lifespan' or not path.startswith(('/api/v1/', '/store-static/')):
            return await self.portal(scope, receive, send)
        if path.startswith('/store-static/catalog/'):
            return await self.portal({**scope, 'path': path.replace('/store-static', '', 1)}, receive, send)
        headers = Headers(scope=scope)
        room = self.rooms.find(room_code(headers))
        if scope['type'] == 'websocket':
            return await self.live(room, headers, scope, receive, send)
        if path.startswith(CLOSED):
            return await problem(404, 'not_found', 'This is not part of the public demo.')(scope, receive, send)
        if room is None:
            return await problem(401, 'demo_room_closed', 'This demo shop has closed. Open the demo again.')(scope, receive, send)
        kind = ai_cost(scope['method'], path)
        if int(headers.get('content-length') or 0) > MAX_UPLOAD:
            return await problem(413, 'request_too_large', MESSAGES['upload'])(scope, receive, send)
        if kind and not self.limits.take(kind, room.code):
            return await problem(429, 'demo_limit', MESSAGES[kind])(scope, receive, send)
        room.busy += 1
        try:
            await room.app(scope, receive, send)
        finally:
            room.busy -= 1
            room.used_at = time.monotonic()

    async def live(self, room, headers, scope, receive, send):
        """A call in the room's own Live, with a time limit and a fair share for everybody."""
        refused = None
        if room is None or scope['path'] != '/api/v1/live' or headers.get('origin') not in (None, origin_of(headers, scope['scheme'])):
            refused = 'This demo shop has closed. Open the demo again.'
        elif self.limits.live >= LIVE_AT_ONCE:
            refused = MESSAGES['live_busy']
        elif (allowed := self.limits.left('live_seconds', room.code)) < 10:
            refused = MESSAGES['live_seconds']
        if refused:
            await receive()
            await send({'type': 'websocket.accept'})
            await send({'type': 'websocket.send', 'text': json.dumps({'type': 'error', 'message': refused})})
            return await send({'type': 'websocket.close', 'code': 1000})
        started, over = time.monotonic(), asyncio.Event()
        inbox = asyncio.Queue(maxsize=256)

        async def listen():
            while True:
                message = await receive()
                await inbox.put(message)
                if message['type'] == 'websocket.disconnect':
                    return

        async def ring_off():
            await asyncio.sleep(min(LIVE_SESSION_SECONDS, allowed))
            over.set()
            await send({'type': 'websocket.send', 'text': json.dumps({'type': 'ended', 'message': MESSAGES['live_over']})})
            # The room sees an ordinary hang-up, so it saves what was said.
            while not inbox.empty():
                inbox.get_nowait()
            await inbox.put({'type': 'websocket.disconnect', 'code': 1000})

        async def answer(message):
            if not over.is_set() or message['type'] == 'websocket.close':
                await send(message)

        room.busy += 1
        self.limits.live += 1
        tasks = [asyncio.create_task(listen()), asyncio.create_task(ring_off())]
        try:
            await room.app(scope, inbox.get, answer)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            self.limits.live -= 1
            self.limits.spend('live_seconds', room.code, round(time.monotonic() - started))
            room.busy -= 1
            room.used_at = time.monotonic()

    async def enter(self, request, *, create=True):
        code = room_code(request.headers)
        room = self.rooms.find(code)
        if room or not create:
            return room
        if not self.limits.may_open(address(request)):
            raise HTTPException(429, detail={'code': 'demo_limit', 'message': MESSAGES['rooms']})
        try:
            return await self.rooms.open(origin_of(request.headers, request.url.scheme), code if code in self.rooms.opening else None)
        except Full:
            raise HTTPException(503, detail={'code': 'demo_full', 'message': 'The demo is full at the moment. Please try again in a few minutes.'}) from None

    def remember(self, response, room, request):
        response.set_cookie(COOKIE, room.code, max_age=86400, httponly=True, samesite='lax', secure=secure(request.headers, request.url.scheme))
        response.headers['Cache-Control'] = 'no-store'
        return response

    def build_portal(self):
        @asynccontextmanager
        async def lifespan(_app):
            await self.rooms.start()
            try:
                yield
            finally:
                await self.rooms.stop()

        portal = FastAPI(title='SellerPilot demo', docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

        @portal.middleware('http')
        async def headers(request, call_next):
            response = await call_next(request)
            for name, value in SECURITY.items():
                response.headers.setdefault(name, value)
            path = request.url.path
            if response.status_code == 200 and path.startswith(('/_expo/static/', '/assets/', '/ui/assets/', '/ui/fonts/')):
                response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
            elif path.startswith(('/ui/', '/catalog/')):
                response.headers['Cache-Control'] = 'public, max-age=3600'
            return response

        def describe(room, request):
            return {'room': room.code, 'join': f'{origin_of(request.headers, request.url.scheme)}/join/{room.code}',
                    'left': {kind: self.limits.left(kind, room.code) for kind in ALLOWED}}

        @portal.post('/demo/session')
        async def session(request: Request):
            room = await self.enter(request)
            token = await run_in_threadpool(room.token)
            return self.remember(JSONResponse({'token': token, **describe(room, request)}), room, request)

        @portal.post('/demo/reset')
        async def reset(request: Request):
            room = await self.enter(request)
            try:
                room = await self.rooms.restart(room, origin_of(request.headers, request.url.scheme))
            except Full:
                raise HTTPException(503) from None
            return self.remember(JSONResponse(describe(room, request)), room, request)

        @portal.get('/join/{code}')
        async def join(code: str, request: Request):
            room = self.rooms.find(code) or await self.enter(request)
            return self.remember(RedirectResponse('/app', 303), room, request)

        @portal.get('/demo/store')
        async def catalogue(request: Request):
            room = await self.enter(request)
            return self.remember(JSONResponse({'products': await run_in_threadpool(store.catalogue, room.shop)}), room, request)

        @portal.post('/demo/store/orders')
        async def order(basket: Basket, request: Request):
            room = await self.enter(request)
            try:
                placed = await run_in_threadpool(store.buy, room.shop, [line.model_dump() for line in basket.items])
            except store.StoreError as error:
                return problem(409, 'not_available', str(error))
            await run_in_threadpool(room.notice)  # the seller hears about it now, not at the next check
            return self.remember(JSONResponse(placed, 201), room, request)

        @portal.post('/demo/mask')
        def mask(words: Words):
            return {'text': redact_sensitive_pii(words.text), 'refused': detect_prompt_injection(words.text)}

        @portal.get('/demo/health')
        def health():
            return {'ok': True, 'rooms': len(self.rooms.rooms)}

        app_page = (APP_DIR / 'index.html').read_text(encoding='utf-8').replace('<head>', '<head>' + BOOT, 1) if (APP_DIR / 'index.html').exists() else 'App not built'

        @portal.api_route('/app', methods=['GET', 'HEAD'])
        @portal.api_route('/app/', methods=['GET', 'HEAD'])
        def app():
            return HTMLResponse(app_page, headers={'Cache-Control': 'no-cache'})

        def page():
            return FileResponse(WEB_DIR / 'index.html', headers={'Cache-Control': 'no-cache'})

        # The app links to seller pages of the team's shop; here they lead to the demo store.
        @portal.get('/shop-link/{path:path}')
        def shop_link(path: str):
            return RedirectResponse('/store' + (f'?product={path.removeprefix("product/")}' if path.startswith('product/') else ''), 303)

        @portal.get('/favicon.ico')
        def favicon():
            return FileResponse(WEB_DIR / 'ui/brand/icon.png', headers={'Cache-Control': 'public, max-age=86400'})

        for address_ in ('/', '/phone', '/live', '/store', '/side-panel', '/agent', '/projects', '/originality', '/evidence', '/film'):
            portal.add_api_route(address_, page, methods=['GET', 'HEAD'], include_in_schema=False)
        portal.mount('/catalog', StaticFiles(directory=HERE / 'catalog'), name='catalog')
        portal.mount('/_expo', StaticFiles(directory=APP_DIR / '_expo', check_dir=False), name='expo')
        portal.mount('/assets', StaticFiles(directory=APP_DIR / 'assets', check_dir=False), name='app-assets')
        portal.mount('/ui', StaticFiles(directory=WEB_DIR / 'ui', check_dir=False), name='ui')
        return portal


app = Demo()
