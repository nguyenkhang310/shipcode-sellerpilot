import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import type { ShopNotification } from '../../api/types';
import { SectionHead } from '../../components/ui/SectionHead';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { NOTIFICATION_ICONS, notificationText, type NotificationKind } from './content';

export function NotificationList({ items, onOpen }: { items: ShopNotification[]; onOpen: (kind: NotificationKind) => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const i18n = useI18n();
  const { t, dateTime } = i18n;
  return <View testID="notification-list">
    <SectionHead title={t('Thông báo')} />
    {!items.length ? <View style={ui.listCard}><Text style={ui.caption}>{t('Chưa có thông báo. SellerPilot sẽ báo khi có đơn mới, hàng sắp hết hoặc đánh giá 1–2 sao.')}</Text></View>
      : <View style={ui.grouped}>{items.map((item, index) => {
        const { title, body } = notificationText(item, i18n);
        return <View key={item.id}>{index ? <View style={ui.separator} /> : null}
          <Tap accessibilityRole="button" accessibilityLabel={[item.read ? '' : t('Mới'), title, body].filter(Boolean).join('. ')} onPress={() => onOpen(item.kind)} style={[ui.menuRow, { minHeight: 66, paddingVertical: 10 }]}>
            <Ionicons name={NOTIFICATION_ICONS[item.kind]} size={22} color={item.read ? IOS.secondary : BRAND.orangeInk} />
            <View style={ui.grow}><Text style={[ui.productName, item.read && { fontWeight: '400' }]}>{title}</Text>
              {body ? <Text numberOfLines={1} style={ui.caption}>{body}</Text> : null}
              <Text style={[ui.caption, { fontSize: 13, lineHeight: 18 }]}>{dateTime(item.created_at)}</Text></View>
            {item.read ? null : <View style={[ui.dot, { backgroundColor: BRAND.orange }]} />}
          </Tap></View>;
      })}</View>}
  </View>;
}
