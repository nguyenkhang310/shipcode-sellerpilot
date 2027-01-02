import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

export type Left = { chat: number; photo: number; live_seconds: number };
export type Session = { token: string; room: string; join: string; left: Left };
export type ChatData = {
  run_id: number; conversation_id: string | null; answer: string; intent: string; mode: string; provider: string; model: string | null;
  fallback_reason: string | null; tool: string | null; facts: Record<string, unknown>;
  proposal: { id: number; status: string; sku: string; product_name: string; old_price_vnd: number; new_price_vnd: number } | null;
  product_draft: { id: number } | null;
};
export type Product = {
  id: number; name: string; description: string | null; price: number; stock: number; images: string[]; rating: number | null; ratings: number; sold: number;
  sku: string; category: string; new: boolean; reviews: { stars: number; text: string; reply: string | null; buyer: string }[];
};

export const REPO = 'https://github.com/nguyenkhang310/shipcode-sellerpilot';
export const SITE = 'https://sellerpilot-shipcode.vercel.app';
export const STUDIO = 'https://shipcodestudio.vercel.app';
export const money = (value: number) => Math.round(value).toLocaleString('en-US') + '₫';

async function post<T>(path: string, body?: unknown, token?: string): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined && path.startsWith('/demo/store') && !path.endsWith('orders') ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null) as (T & { detail?: string | { message?: string } }) | null;
  if (!response.ok || !data) {
    const detail = data?.detail;
    throw Object.assign(new Error((typeof detail === 'string' ? detail : detail?.message) || 'The demo did not answer. Please try again.'), { status: response.status });
  }
  return data;
}

let current: Promise<Session> | null = null, opened: Session | null = null;
const watching = new Set<(session: Session) => void>();
/** One private sample shop for this browser. The phone is only shown once it exists. */
export function openSession(again = false) {
  if (!current || again) {
    current = post<Session>('/demo/session');
    current.then(value => { opened = value; for (const show of watching) show(value); }, () => { current = opened = null; });
  }
  return current;
}
export function useSession() {
  const [session, setSession] = useState<Session | null>(opened), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    watching.add(setSession);
    openSession().then(value => { if (active) setSession(value); }, (failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; watching.delete(setSession); };
  }, []);
  return { session, error };
}
/** Talks to the shop as the signed-in seller. A shop that closed is opened again once. */
export async function seller<T>(path: string, body: unknown = {}): Promise<T> {
  try {
    return await post<T>('/api/v1' + path, body, (await openSession()).token);
  } catch (error) {
    if ((error as { status?: number }).status !== 401) throw error;
    return post<T>('/api/v1' + path, body, (await openSession(true)).token);
  }
}
export const catalogue = async () => (await post<{ products: Product[] }>('/demo/store')).products;
export const order = (items: { product_id: number; quantity: number }[]) => post<{ order_id: number; total: number; buyer: string }>('/demo/store/orders', { items });
export const mask = (text: string) => post<{ text: string; refused: boolean }>('/demo/mask', { text });
export async function resetShop() {
  await post('/demo/reset');
  try { for (const key of Object.keys(localStorage)) if (key.startsWith('sellerpilot:conversation:')) localStorage.removeItem(key); } catch { /* Private browsing. */ }
  return openSession(true);
}

/** Links inside the portal change the page without loading it again. */
const PAGES = ['/', '/phone', '/live', '/store', '/side-panel', '/agent', '/projects', '/originality', '/evidence', '/film'];
const SHOP_PAGES = ['/phone', '/live', '/store'];
/** The app's files are fetched while the visitor is still reading, so the phone opens at once. */
async function warmUp() {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const html = await fetch('/app').then(response => response.text()).catch(() => '');
  for (const [, src] of html.matchAll(/<script src="([^"]+)"/g)) document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', as: 'script', href: src }));
}
/** Shows the next page with a short move: forward from the right, back from the left. */
function turn(update: () => void, back: boolean) {
  const view = document as Document & { startViewTransition?: (update: () => void) => { ready: Promise<void>; finished: Promise<void> } };
  // The browser stops drawing until the update returns, so the update must not wait for a frame.
  const apply = () => flushSync(update);
  if (!view.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
  document.documentElement.dataset.turn = back ? 'back' : 'on';
  const { ready, finished } = view.startViewTransition(apply);
  ready.catch(() => { /* A newer click took over. */ }); finished.catch(() => { /* Same. */ });
}
export function usePage() {
  const [page, setPage] = useState(location.pathname);
  useEffect(() => {
    history.scrollRestoration = 'manual';
    let depth = (history.state as { depth?: number } | null)?.depth ?? 0;
    const inside = (event: Event) => {
      const link = (event.target as Element).closest?.('a');
      return link && !link.target && !link.hasAttribute('download') && link.origin === location.origin && PAGES.includes(link.pathname) && !link.hash ? link : null;
    };
    const follow = (event: MouseEvent) => {
      const link = inside(event);
      if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      if (link.pathname === location.pathname) return scrollTo({ top: 0, behavior: 'smooth' });
      const home = link.pathname === '/';
      history.replaceState({ depth, y: scrollY }, '');
      turn(() => { history.pushState({ depth: ++depth, y: 0 }, '', link.href); setPage(location.pathname); scrollTo(0, 0); }, home);
    };
    const show = (event: PopStateEvent) => {
      const state = (event.state ?? {}) as { depth?: number; y?: number }, next = state.depth ?? 0;
      turn(() => { setPage(location.pathname); }, next < depth);
      depth = next;
      requestAnimationFrame(() => scrollTo(0, state.y ?? 0));
    };
    // Pointing at a page that needs a shop is enough to start preparing it.
    const prepare = (event: PointerEvent) => { const link = inside(event); if (link && SHOP_PAGES.includes(link.pathname)) openSession().catch(() => { /* The page itself says why. */ }); };
    const idle = setTimeout(() => void warmUp(), 1200);
    addEventListener('popstate', show); document.addEventListener('click', follow); document.addEventListener('pointerover', prepare);
    return () => { clearTimeout(idle); removeEventListener('popstate', show); document.removeEventListener('click', follow); document.removeEventListener('pointerover', prepare); };
  }, []);
  return page;
}
export function useNarrow(width = 860) {
  const [narrow, setNarrow] = useState(() => matchMedia(`(max-width: ${width}px)`).matches);
  useEffect(() => {
    const query = matchMedia(`(max-width: ${width}px)`), change = () => setNarrow(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, [width]);
  return narrow;
}
