"""Security headers and defensive network utilities for ShipCode SellerPilot.
Follows Cloudflare security-audit-skill guidelines (CLIENT-SIDE.md, WEB-PROTOCOL-AND-AUTH.md).
"""
import ipaddress
import socket
from urllib.parse import urlparse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Enforces standard defensive HTTP headers to neutralize Clickjacking, MIME sniffing, and framing."""
    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        headers = response.headers
        headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        headers.setdefault("X-Content-Type-Options", "nosniff")
        headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        headers.setdefault("X-XSS-Protection", "1; mode=block")
        headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        return response


def is_safe_external_url(url: str, *, ai_endpoint=False) -> bool:
    """Use exact trusted HTTPS origins for cloud AI. Never resolve user-provided AI hosts."""
    try:
        parsed = urlparse(url)
        if not parsed.hostname or parsed.username is not None or parsed.password is not None:
            return False
        if ai_endpoint:
            return (parsed.scheme == 'https' and parsed.netloc in
                    {'generativelanguage.googleapis.com', 'api.groq.com'})
        if parsed.scheme not in ('http', 'https'):
            return False
        addresses = socket.getaddrinfo(parsed.hostname, parsed.port)
        return bool(addresses) and all(ipaddress.ip_address(info[4][0]).is_global for info in addresses)
    except (OSError, ValueError):
        return False
