/** The public demo (`demo/` in this repository) shows this app inside a phone on a web page.
 * Every function here does nothing in the builds sellers use: the switch is set at build time. */
import type { MainTab } from '../components/layout/BottomNav';
import type { AppLanguage } from '../i18n/languages';

export const DEMO = process.env.EXPO_PUBLIC_DEMO === '1';

export type PortalMessage = { sellerpilot: 'tab'; tab: MainTab } | { sellerpilot: 'ask'; text: string }
  | { sellerpilot: 'photo'; uri: string; text: string } | { sellerpilot: 'live' } | { sellerpilot: 'refresh' }
  | { sellerpilot: 'theme'; dark: boolean } | { sellerpilot: 'language'; language: AppLanguage };
type AppState = { sellerpilot: 'state'; tab: MainTab; dark: boolean; live: boolean; language: AppLanguage };

const framed = () => typeof window !== 'undefined' && window.parent !== window;
/** Space for the status bar and the home bar drawn around the app by the phone on the page. */
export const phoneInsets = DEMO && framed() && new URLSearchParams(location.search).get('frame') === 'phone'
  ? { top: 59, right: 0, bottom: 26, left: 0 } : null;

/** The demo server opens a private sample shop for this browser and signs the visitor in to it. */
export async function demoToken(): Promise<string> {
  const response = await fetch('/demo/session', { method: 'POST' });
  const body = await response.json() as { token?: string; detail?: { message?: string } };
  if (!response.ok || !body.token) throw new Error(body.detail?.message || 'The demo is not available right now.');
  return body.token;
}

export const reopenDemo = () => { if (DEMO) location.reload(); };

export function tellPortal(state: Omit<AppState, 'sellerpilot'>) {
  if (DEMO && framed()) window.parent.postMessage({ sellerpilot: 'state', ...state } satisfies AppState, location.origin);
}

export function listenPortal(handle: (message: PortalMessage) => void) {
  if (!DEMO || !framed()) return () => {};
  const receive = (event: MessageEvent) => {
    if (event.origin === location.origin && event.source === window.parent && typeof event.data?.sellerpilot === 'string') handle(event.data as PortalMessage);
  };
  window.addEventListener('message', receive);
  return () => window.removeEventListener('message', receive);
}
