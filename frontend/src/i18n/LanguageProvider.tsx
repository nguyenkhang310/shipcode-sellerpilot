import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { DEFAULT_LANGUAGE, isAppLanguage, localeOf, type AppLanguage } from './languages';
import { createFormatters, translateText, type Message, type Values } from './translate';

const STORAGE_KEY = 'sellerpilot.language';

function buildI18n(language: AppLanguage) {
  return {
    language, ...createFormatters(language),
    t: (message: Message, values?: Values) => translateText(language, message, values),
    /** For text that reaches the UI at runtime: server errors, thrown messages, stored labels. */
    tr: (text: string, values?: Values) => translateText(language, text, values),
  };
}
export type I18n = ReturnType<typeof buildI18n> & { setLanguage: (language: AppLanguage) => void };
const LanguageContext = createContext<I18n | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<AppLanguage>(DEFAULT_LANGUAGE);
  const chosen = useRef(false), writes = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(STORAGE_KEY).then(saved => {
      if (active && !chosen.current && isAppLanguage(saved)) setLanguage(saved);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => { if (Platform.OS === 'web') document.documentElement.lang = localeOf(language); }, [language]);
  const value = useMemo(() => ({
    ...buildI18n(language),
    setLanguage(next: AppLanguage) {
      chosen.current = true;
      setLanguage(next);
      writes.current = writes.current.then(() => AsyncStorage.setItem(STORAGE_KEY, next)).catch(() => undefined);
    },
  }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n() {
  const value = useContext(LanguageContext);
  if (!value) throw new Error('useI18n requires LanguageProvider');
  return value;
}
