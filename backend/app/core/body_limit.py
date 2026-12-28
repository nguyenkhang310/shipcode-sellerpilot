"""Refuse oversized uploads before they fill the server's memory.

A JSON body is read completely before the sign-in check runs, so without a limit
anyone who can reach the port could make the server hold an arbitrary amount.
"""
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

MEGABYTE = 1024 * 1024
DEFAULT_LIMIT = MEGABYTE
# Six photos of 8 MB as base64, and the side panel's six compressed photos.
UPLOAD_LIMITS = {'/api/v1/product-drafts': 70 * MEGABYTE, '/api/v1/browser-connector': 12 * MEGABYTE}
TOO_LARGE = {'code': 'request_too_large', 'message': 'Dữ liệu gửi lên quá lớn. Bạn chọn ảnh nhỏ hơn rồi thử lại nhé.'}


class BodyLimitMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        limit = DEFAULT_LIMIT
        if headers.get('authorization'):
            limit = next((size for path, size in UPLOAD_LIMITS.items() if scope['path'].startswith(path)), limit)
        length = headers.get('content-length', '')
        if length.isdigit() and int(length) > limit:
            return await self.refuse(scope, receive, send)
        received, refused, started = 0, False, False

        async def counted():
            # A chunked body does not say how much will come, so count what arrives.
            nonlocal received, refused
            if received <= limit:
                message = await receive()
                received += len(message.get('body', b''))
                if received <= limit:
                    return message
                refused = not started
            return {'type': 'http.disconnect'}

        async def answer(message):
            nonlocal started
            if not refused:
                started = True
                await send(message)

        try:
            await self.app(scope, counted, answer)
        except Exception:
            if not refused:
                raise
        if refused:
            await self.refuse(scope, receive, send)

    @staticmethod
    async def refuse(scope, receive, send):
        await JSONResponse({'detail': TOO_LARGE}, status_code=413)(scope, receive, send)
