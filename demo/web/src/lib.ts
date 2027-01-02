import { useEffect, useState } from 'react';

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

let current: Promise<Session> | null = null;
/** One private sample shop for this browser. The phone is only shown once it exists. */
export function openSession(again = false) {
  if (!current || again) {
    current = post<Session>('/demo/session');
    current.catch(() => { current = null; });
  }
  return current;
}
export function useSession() {
  const [session, setSession] = useState<Session | null>(null), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    openSession().then(value => { if (active) setSession(value); }, (failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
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
export function usePage() {
  const [page, setPage] = useState(location.pathname);
  useEffect(() => {
    const show = () => { setPage(location.pathname); };
    const follow = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.('a');
      if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || link.target || link.hasAttribute('download')
        || link.origin !== location.origin || !PAGES.includes(link.pathname) || link.hash) return;
      event.preventDefault();
      const go = () => { history.pushState(null, '', link.href); show(); scrollTo(0, 0); };
      const view = document as Document & { startViewTransition?: (update: () => void) => unknown };
      if (view.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) view.startViewTransition(() => new Promise<void>(done => { go(); requestAnimationFrame(() => done()); }));
      else go();
    };
    addEventListener('popstate', show); document.addEventListener('click', follow);
    return () => { removeEventListener('popstate', show); document.removeEventListener('click', follow); };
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
