import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

type Language = 'vi' | 'en';
const key = 'sellerpilot.ui.language';
const LanguageContext = createContext({ language: 'vi' as Language, change: (_: Language) => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>('vi');
  const chosen = useRef(false);
  useEffect(() => {
    void AsyncStorage.getItem(key).then(value => {
      if (!chosen.current && value === 'en') setLanguage(value);
    }).catch(() => undefined);
  }, []);
  function change(value: Language) {
    chosen.current = true;
    setLanguage(value);
    void AsyncStorage.setItem(key, value).catch(() => undefined);
  }
  return <LanguageContext.Provider value={{ language, change }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const { language } = useContext(LanguageContext);
  return (vi: string, en: string) => language === 'en' ? en : vi;
}

export function LanguageSwitch() {
  const { language, change } = useContext(LanguageContext);
  const { IOS } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={language === 'vi' ? 'English' : 'Tiếng Việt'}
    style={{ minWidth: 42, minHeight: 42, alignItems: 'center', justifyContent: 'center' }}
    onPress={() => change(language === 'vi' ? 'en' : 'vi')}>
    <Text style={{ fontWeight: '700', color: IOS.label }}>{language === 'vi' ? 'EN' : 'VI'}</Text>
  </Pressable>;
}
