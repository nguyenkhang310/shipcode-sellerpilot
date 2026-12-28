import type { AppLanguage } from '../../i18n/languages';
import type { NotificationKind } from './content';
import type { SystemSupport } from './system';

let onOpenKind: ((kind: NotificationKind) => void) | undefined;

// Chrome on Android only allows notifications from a service worker, and no browser allows them on plain HTTP.
const supported = () => typeof Notification !== 'undefined' && globalThis.isSecureContext && !/Android/i.test(navigator.userAgent);

export async function systemSupport(): Promise<SystemSupport> {
  return !supported() ? 'none' : Notification.permission === 'denied' ? 'blocked' : 'ready';
}

export async function enableSystem(_language: AppLanguage, ask: boolean): Promise<boolean> {
  if (!supported()) return false;
  return (Notification.permission === 'default' && ask ? await Notification.requestPermission() : Notification.permission) === 'granted';
}

export async function disableSystem() {}

export function showSystem(kind: NotificationKind, title: string, body: string) {
  if (!supported() || Notification.permission !== 'granted' || !document.hidden) return;
  try {
    // One entry per kind: a newer order alert replaces the older one.
    const shown = new Notification(title, { body, tag: 'sellerpilot-' + kind, icon: document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href });
    shown.onclick = () => { window.focus(); shown.close(); onOpenKind?.(kind); };
  } catch { /* The in-app list still has it. */ }
}
export const watchesWhileHidden = true;

export function listenSystem(onOpen: (kind: NotificationKind) => void): () => void {
  onOpenKind = onOpen;
  return () => { if (onOpenKind === onOpen) onOpenKind = undefined; };
}
