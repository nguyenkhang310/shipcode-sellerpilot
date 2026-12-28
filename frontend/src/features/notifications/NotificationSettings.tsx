import { Switch, Text, View } from 'react-native';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { watchesWhileHidden } from './system';
import { systemAlerts, useSystemAlerts } from './systemAlerts';

const NOTES = {
  blocked: 'Thông báo đang bị chặn. Bật lại trong cài đặt của thiết bị hoặc trình duyệt.',
  'expo-go': 'Expo Go không nhận thông báo đẩy, cần bản cài riêng. App vẫn báo ngay khi đang mở.',
  setup: 'Bản cài này chưa gắn dự án Expo nên chưa nhận được thông báo đẩy. App vẫn báo ngay khi đang mở.',
  none: 'Trình duyệt này không hỗ trợ thông báo. App vẫn báo ngay khi đang mở.',
} as const;

export function NotificationSettings() {
  const { ui, IOS, BRAND } = useTheme();
  const { t, language } = useI18n();
  const { support, on, busy, failed } = useSystemAlerts();
  if (!support) return null;
  const note = support !== 'ready' ? NOTES[support] : watchesWhileHidden
    ? 'Báo đơn mới, hàng sắp hết và đánh giá thấp khi bạn đang ở tab khác. Cần giữ SellerPilot mở.'
    : 'Báo đơn mới, hàng sắp hết và đánh giá thấp cả khi đã đóng app. Không hiện tên khách hay số tiền.';
  return <View testID="notification-settings" style={ui.listCard}>
    <View style={ui.between}><Text style={[ui.productName, ui.grow]}>{t('Thông báo ngoài app')}</Text>
      <Switch accessibilityLabel={t('Thông báo ngoài app')} value={on} disabled={busy || support !== 'ready'} onValueChange={value => void systemAlerts.change(value, language)} trackColor={{ true: BRAND.orange, false: IOS.fill }} /></View>
    <Text style={ui.caption}>{t(note)}</Text>
    {failed ? <Text accessibilityRole="alert" style={ui.error}>{t('Chưa đổi được thông báo. Kiểm tra kết nối rồi thử lại.')}</Text> : null}
  </View>;
}
