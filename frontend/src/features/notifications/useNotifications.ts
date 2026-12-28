import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '../../api/client';
import { getNotifications, readNotifications } from '../../api/sellerPilot';
import type { NotificationFeed, ShopNotification } from '../../api/types';
import { inExtension } from '../../integrations/extension';
import { isNotificationKind } from './content';
import { watchesWhileHidden } from './system';
import { useSystemAlerts } from './systemAlerts';

const POLL_MS = 15_000;
const EMPTY: ShopNotification[] = [];

/** One small check that runs on every tab, unlike the dashboard's own refresh. */
export function useNotifications(onNews: (fresh: ShopNotification[]) => void) {
  const [feed, setFeed] = useState<NotificationFeed | null>(null);
  const { on } = useSystemAlerts();
  const seen = useRef<number | null>(null), busy = useRef(false), stopped = useRef(false), rest = useRef(0), shown = useRef('');
  const news = useRef(onNews); news.current = onNews;
  const accept = useCallback((data: NotificationFeed) => {
    if (!Array.isArray(data?.items) || typeof data.unread !== 'number') return;
    const items = data.items.filter(item => isNotificationKind(item.kind));
    const newest = items[0]?.id ?? 0;
    const fresh = seen.current === null ? [] : items.filter(item => item.id > seen.current! && !item.read);
    seen.current = newest;
    // Most checks bring nothing new and should not render anything.
    const next = JSON.stringify([items, data.unread, data.tasks]);
    if (next !== shown.current) { shown.current = next; setFeed({ ...data, items }); }
    if (fresh.length) news.current(fresh);
  }, []);
  const refresh = useCallback(async () => {
    if (busy.current || stopped.current || inExtension()) return;
    busy.current = true;
    try { accept((await getNotifications()).data); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) stopped.current = true;
      // A server in trouble is asked once a minute, not every fifteen seconds.
      else if (error instanceof ApiError && error.status >= 500) rest.current = 3;
    }
    finally { busy.current = false; }
  }, [accept]);
  useEffect(() => {
    const visible = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    const poll = () => {
      if (rest.current > 0) rest.current--;
      else if (visible() || on && watchesWhileHidden) void refresh();
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') poll(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, [on, refresh]);
  const markRead = useCallback(async () => {
    if (!seen.current) return;
    // The badge clears at once; the rows keep their "new" mark until the list is opened again.
    setFeed(current => current && { ...current, unread: 0 });
    shown.current = '';
    await readNotifications(seen.current).catch(() => undefined);
  }, []);
  return { items: feed?.items ?? EMPTY, unread: feed?.unread ?? 0, tasks: feed?.tasks, refresh, markRead };
}
