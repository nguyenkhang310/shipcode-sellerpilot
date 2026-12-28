import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

/** Tells the rest of the app that a Live conversation is on screen. */
export function setLiveOpen(value: boolean) {
  if (open === value) return;
  open = value;
  listeners.forEach(listener => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useLiveOpen = () => useSyncExternalStore(subscribe, () => open, () => false);
