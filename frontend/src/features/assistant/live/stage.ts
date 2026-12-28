import { useSyncExternalStore } from 'react';
import type { LiveMood } from './LiveLight';

type Stage = { open: boolean; mood: LiveMood; energy: number };

const CLOSED: Stage = { open: false, mood: 'resting', energy: 0 };
let stage = CLOSED;
const listeners = new Set<() => void>();

/** The light sits above the app header while the conversation lives inside the chat tab. */
export const liveStage = {
  /** Loudness of whoever is talking, from 0 to 1. Read every frame, so it stays outside React state. */
  level: { current: 0 },
  show(mood: LiveMood, energy = 0) {
    if (stage.open && stage.mood === mood && stage.energy === energy) return;
    stage = { open: true, mood, energy };
    listeners.forEach(listener => listener());
  },
  hide() {
    if (!stage.open) return;
    // Keep the last mood so the light does not change while it leaves.
    stage = { ...stage, open: false };
    listeners.forEach(listener => listener());
  },
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useLiveStage = () => useSyncExternalStore(subscribe, () => stage, () => CLOSED);
export const useLiveStageOpen = () => useSyncExternalStore(subscribe, () => stage.open, () => false);
