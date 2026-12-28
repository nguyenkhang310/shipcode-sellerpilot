import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import type { AppLanguage } from '../../i18n/languages';
import { disableSystem, enableSystem, systemSupport, type SystemSupport } from './system';

type State = { support: SystemSupport | null; on: boolean; busy: boolean; failed: boolean };
const KEY = 'sellerpilot.notifications';
let state: State = { support: null, on: false, busy: false, failed: false };
const listeners = new Set<() => void>();
const set = (change: Partial<State>) => { state = { ...state, ...change }; listeners.forEach(listener => listener()); };

/** Alerts outside the app, remembered on this device. Shared by the settings switch and the background check. */
export const systemAlerts = {
  current: () => state,
  /** Runs at every sign-in: a phone is linked to one session, so it has to be linked again. */
  async restore(language: AppLanguage) {
    try {
      const support = await systemSupport();
      const wanted = support === 'ready' && await AsyncStorage.getItem(KEY) === 'on';
      set({ support, failed: false, on: wanted && await enableSystem(language, false) });
    } catch { set({ support: state.support ?? 'none', on: false }); }
  },
  async change(on: boolean, language: AppLanguage) {
    if (state.busy) return;
    set({ busy: true, failed: false });
    try {
      const active = on && await enableSystem(language, true);
      if (!on) await disableSystem();
      await AsyncStorage.setItem(KEY, active ? 'on' : 'off');
      set({ on: active, support: await systemSupport() });
    } catch { set({ failed: true }); }
    finally { set({ busy: false }); }
  },
};
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useSystemAlerts = () => useSyncExternalStore(subscribe, () => state, () => state);
