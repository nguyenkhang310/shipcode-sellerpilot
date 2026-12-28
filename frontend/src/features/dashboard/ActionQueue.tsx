import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { ManagementData } from '../../api/types';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import type { ManagementRoute } from './DashboardScreen';

export function ActionQueue({ data, stale, onOpen }: { data: ManagementData; stale: boolean; onOpen: (route: ManagementRoute) => void }) {
  const { IOS, BRAND, ui } = useTheme();
  const { t, count } = useI18n();
  const items = [
    { label: 'Chờ xác nhận', title: '{count} đơn chờ xác nhận', value: data.tasks.pending_orders, route: { kind: 'orders', status: 'pending' } },
    { label: 'Chờ lấy hàng', title: '{count} đơn chờ lấy hàng', value: data.tasks.packing_orders, route: { kind: 'orders', status: 'paid' } },
    { label: 'Sắp hết hàng', title: '{count} sản phẩm sắp hết', value: data.tasks.low_stock_products, route: { kind: 'inventory' } },
  ] as const;
  const priority = items.find(item => item.value > 0);
  const idle = !stale && !priority;
  const title = stale ? t('Cần cập nhật số liệu') : priority ? t(priority.title, { count: count(priority.value) }) : t('Không có mục chờ xử lý');
  return <View testID="action-queue" style={ui.card}>
    <View style={ui.row}>
      <View style={[ui.iconTile, { width: 48, height: 48, borderRadius: 16, backgroundColor: idle ? IOS.greenSoft : BRAND.orangeSoft }]}>
        <Ionicons name={idle ? 'checkmark' : stale ? 'refresh-outline' : 'time-outline'} size={24} color={idle ? IOS.green : BRAND.orangeInk} /></View>
      <View style={ui.grow}><Text numberOfLines={2} style={[ui.listTitle, { fontSize: 18, lineHeight: 24 }]}>{title}</Text>
        <Text style={ui.caption}>{t('Đang chờ xử lý trên toàn shop')}</Text></View>
    </View>
    <View style={[s.lanes, { borderColor: IOS.separator }]}>{items.map(item => <Tap key={item.label} accessibilityRole="button" accessibilityLabel={t(item.label) + ': ' + (stale ? t('chờ cập nhật') : count(item.value))} onPress={() => onOpen(item.route)} style={s.lane}>
      <Text numberOfLines={1} style={ui.metricValue}>{stale ? '—' : count(item.value)}</Text>
      <Text numberOfLines={2} style={[ui.caption, { fontSize: 13, lineHeight: 18 }]}>{t(item.label)}</Text>
    </Tap>)}</View>
    <Tap accessibilityRole="button" accessibilityLabel={title} onPress={() => onOpen(stale || !priority ? { kind: 'tasks' } : priority.route)} style={idle ? ui.secondaryButton : ui.primaryButton}>
      <Text style={idle ? ui.secondaryText : ui.primaryText}>{idle || stale ? t('Xem tất cả') : t('Xử lý ngay')}</Text>
    </Tap>
  </View>;
}

const s = StyleSheet.create({
  lanes: { flexDirection: 'row', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, marginTop: 16, marginBottom: 16 },
  lane: { flex: 1, minWidth: 0, minHeight: 52, gap: 2 },
});
