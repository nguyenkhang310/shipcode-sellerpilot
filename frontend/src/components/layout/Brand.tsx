import { Image, Text, View } from 'react-native';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';

const ACCOUNT_LOGO = require('../../../assets/hcm-ute-account-logo.png');

export function Wordmark({ size = 25 }: { size?: number }) {
  const { ui } = useTheme();
  return <Text numberOfLines={1} style={[ui.wordmark, { fontSize: size, lineHeight: size + 5 }]}>SellerPilot</Text>;
}

export function AccountAvatar() {
  const { ui } = useTheme();
  const { t } = useI18n();
  return <View style={ui.avatar}><Image accessibilityLabel={t('Logo Trường Đại học Sư phạm Kỹ thuật Thành phố Hồ Chí Minh')}
    source={ACCOUNT_LOGO} resizeMode="contain" fadeDuration={0} style={ui.avatarImage} /></View>;
}
