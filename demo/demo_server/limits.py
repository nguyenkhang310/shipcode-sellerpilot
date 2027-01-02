"""Keep a public demo affordable: how much AI one visitor, and everyone together, may use in a day."""
import re
import time
from collections import defaultdict, deque

DAY = 86400
# what it covers -> (per visitor, everyone together) in 24 hours
ALLOWED = {'chat': (60, 1500), 'photo': (12, 250), 'live_seconds': (600, 7200)}
ROOMS_PER_ADDRESS = (30, 3600)
LIVE_SESSION_SECONDS = 240
LIVE_AT_ONCE = 4
MAX_UPLOAD = 24 * 1024 * 1024
MESSAGES = {
    'chat': 'This demo shop has used its AI questions for today. Everything else still works.',
    'photo': 'This demo shop has used its photo listings for today. Everything else still works.',
    'live_seconds': 'This demo shop has used its Live minutes for today. You can keep chatting by text.',
    'live_busy': 'Several people are trying Live right now. Please try again in a few minutes.',
    'live_over': 'A demo call lasts up to four minutes. Open Live again to keep talking.',
    'rooms': 'Too many demo shops were opened from this network. Please try again in an hour.',
    'upload': 'Please choose photos smaller than 24 MB in total.',
}


def ai_cost(method, path):
    """Which allowance a request draws from, or None when it never reaches a model."""
    if method != 'POST':
        return None
    if path == '/api/v1/chat':
        return 'chat'
    return 'photo' if re.fullmatch(r'/api/v1/product-drafts(?:/images?-data)?', path) else None


class Limits:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.used = defaultdict(deque)  # (kind, who) -> (when, amount)
        self.live = 0

    def _sum(self, key, window=DAY):
        entries, now = self.used[key], self.clock()
        while entries and now - entries[0][0] > window:
            entries.popleft()
        return sum(amount for _, amount in entries)

    def left(self, kind, room):
        mine, everyone = ALLOWED[kind]
        return max(0, min(mine - self._sum((kind, room)), everyone - self._sum((kind, None))))

    def spend(self, kind, room, amount=1):
        now = self.clock()
        self.used[(kind, room)].append((now, amount))
        self.used[(kind, None)].append((now, amount))

    def take(self, kind, room):
        if self.left(kind, room) < 1:
            return False
        self.spend(kind, room)
        return True

    def may_open(self, address):
        self.forget_idle()
        count, window = ROOMS_PER_ADDRESS
        key = ('room', address)
        if self._sum(key, window) >= count:
            return False
        self.used[key].append((self.clock(), 1))
        return True

    def forget_idle(self):
        for key in [key for key, entries in self.used.items() if not entries or self.clock() - entries[-1][0] > DAY]:
            del self.used[key]
