import { Text, View } from 'react-native';
import { Segmented } from '../components/ui/Segmented';
import { useTheme } from '../theme/ThemeProvider';
import { useI18n } from './LanguageProvider';
import { LANGUAGES } from './languages';

export function LanguageSettings() {
  const { ui } = useTheme();
  const { t, language, setLanguage } = useI18n();
  return <View testID="language-settings" style={{ gap: 10 }}>
    <Text style={ui.productName}>{t('Ngôn ngữ ứng dụng')}</Text>
    <Segmented label={t('Ngôn ngữ ứng dụng')} value={language} onChange={setLanguage}
      options={LANGUAGES.map(item => [item.code, item.label, item.short] as const)} />
  </View>;
}
