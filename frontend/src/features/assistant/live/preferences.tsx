import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { API_URL } from '../../../api/client';
import { Segmented } from '../../../components/ui/Segmented';
import { LANGUAGES } from '../../../i18n/languages';
import { useI18n } from '../../../i18n/LanguageProvider';
import { useTheme } from '../../../theme/ThemeProvider';
import { useAuth } from '../../auth/AuthProvider';
import { parseLivePreferences, type LivePreferences } from './locale';

const Preferences = createContext<null | {
  value: LivePreferences;
  ready: boolean;
  update: (change: Partial<LivePreferences>) => void;
}>(null);

export const useLivePreferences = () => useContext(Preferences);

export function LivePreferencesProvider({ children }: { children: ReactNode }) {
  const user = useAuth()?.user;
  const { language } = useI18n();
  const storageKey = 'sellerpilot:live:' + API_URL + ':' + user?.shop.slug + ':' + user?.user.id;
  const [stored, setStored] = useState<{ key: string; raw: string | null }>();
  const ready = stored?.key === storageKey;
  const raw = ready ? stored.raw : null;
  const latest = useRef(raw);
  latest.current = raw;
  const writes = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(storageKey).catch(() => null).then(saved => {
      if (active) setStored({ key: storageKey, raw: saved });
    });
    return () => { active = false; };
  }, [storageKey]);

  const context = useMemo(() => ({
    value: parseLivePreferences(raw, language), ready,
    update(change: Partial<LivePreferences>) {
      if (!ready) return;
      const next = latest.current = JSON.stringify({ ...parseLivePreferences(latest.current, language), ...change, app: language });
      setStored({ key: storageKey, raw: next });
      writes.current = writes.current.then(() => AsyncStorage.setItem(storageKey, next)).catch(() => {});
    },
  }), [ready, storageKey, raw, language]);
  return <Preferences.Provider value={context}>{children}</Preferences.Provider>;
}

export function LiveVoiceSettings() {
  const preferences = useLivePreferences();
  const { ui } = useTheme();
  const { t } = useI18n();
  if (!preferences) return null;
  const { value, update, ready } = preferences;
  return <View style={[ui.card, { gap: 14 }]} testID="live-voice-settings">
    <Text accessibilityRole="header" style={ui.listTitle}>{t('Trợ lý Live')}</Text>
    <View style={{ gap: 7 }}>
      <Text style={ui.fieldLabel}>{t('Ngôn ngữ trò chuyện')}</Text>
      <Segmented label={t('Ngôn ngữ trò chuyện')} value={value.language} disabled={!ready}
        options={LANGUAGES.map(item => [item.code, item.spoken, item.code === 'vi' ? 'Việt' : undefined] as const)} onChange={language => update({ language })} />
      <Text style={ui.caption}>{t('Live hiểu cả bốn ngôn ngữ và trả lời theo câu bạn vừa nói. Lựa chọn này dùng khi bắt đầu.')}</Text>
    </View>
    <View style={{ gap: 7 }}>
      <Text style={ui.fieldLabel}>{t('Giọng nói')}</Text>
      <Segmented label={t('Giọng nói')} value={value.voice} disabled={!ready}
        options={[['female', t('Nữ')], ['male', t('Nam')]]} onChange={voice => update({ voice })} />
    </View>
    <Text style={ui.caption}>{t('Ảnh và giọng nói được gửi cho AI xử lý. Tránh gửi thông tin riêng tư.')}</Text>
  </View>;
}
