import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ManagementData } from '../../api/types';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { BatchOrders } from './BatchOrders';
import type { ManagementRoute } from './DashboardScreen';

/** What to do first today. The server ranks the queues; older servers send counts only.
 *  When a refresh fails the rows stay in place without numbers, so the page does not jump. */
export function ActionQueue({ data, stale, reduceMotion, onOpen, onStore, onRefresh }: {
  data: ManagementData; stale: boolean; reduceMotion: boolean;
  onOpen: (route: ManagementRoute) => void; onStore: (path: string) => void; onRefresh: () => void;
}) {
  const { IOS, BRAND, ui } = useTheme();
  const { t, count, dateTime } = useI18n();
  const [reviewing, setReviewing] = useState(false);
  const { tasks, daily_plan: plan } = data;
  const step = (kind: 'inventory' | 'orders' | 'reviews') => plan?.steps.find(item => item.kind === kind);
  const oldest = plan?.orders[0], critical = step('reviews')?.critical ?? 0;
  const queues = {
    orders: { label: t('Chờ xác nhận'), title: t('{count} đơn chờ xác nhận', { count: count(tasks.pending_orders) }), value: tasks.pending_orders,
      hint: oldest ? t('Đơn cũ nhất từ {time}', { time: dateTime(oldest.created_at) }) : '', open: () => onOpen({ kind: 'orders', status: 'pending' }) },
    packing: { label: t('Chờ lấy hàng'), title: t('{count} đơn chờ lấy hàng', { count: count(tasks.packing_orders) }), value: tasks.packing_orders,
      hint: t('Đóng gói và bàn giao vận chuyển'), open: () => onOpen({ kind: 'orders', status: 'paid' }) },
    inventory: { label: t('Sắp hết hàng'), title: t('{count} sản phẩm sắp hết', { count: count(tasks.low_stock_products) }), value: tasks.low_stock_products,
      hint: step('inventory')?.sample?.slice(0, 2).map(item => item.stock > 0 ? t('{sku} còn {stock}', { sku: item.sku, stock: count(item.stock) }) : t('{sku} đã hết', { sku: item.sku })).join(' · ') ?? '',
      open: () => onOpen({ kind: 'inventory' }) },
    reviews: { label: t('Đánh giá'), title: t('{count} đánh giá chưa trả lời', { count: count(tasks.unanswered_reviews) }), value: tasks.unanswered_reviews,
      hint: critical ? t('{count} đánh giá 1–2 sao nên trả lời trước', { count: count(critical) }) : '', open: () => onStore('/seller/reviews?unanswered=1') },
  };
  const order = (plan?.steps.map(item => item.kind) ?? ['orders', 'inventory', 'reviews'])
    .flatMap(kind => kind === 'orders' ? ['orders', 'packing'] as const : [kind]);
  if (!order.includes('packing')) order.push('packing');
  const items = order.map(key => ({ key, ...queues[key] })).filter(item => item.value > 0);
  const first = items[0], ready = plan?.orders.length ?? 0;
  const idle = !stale && !first;
  return <View testID="action-queue" style={[ui.card, { paddingHorizontal: 0 }]}>
    {!first ? <View style={[ui.row, s.notice]}>
      <View style={[ui.iconTile, s.tile, { backgroundColor: idle ? IOS.greenSoft : BRAND.orangeSoft }]}>
        <Ionicons name={idle ? 'checkmark' : 'refresh-outline'} size={24} color={idle ? IOS.green : BRAND.orangeInk} /></View>
      <View style={ui.grow}><Text style={ui.listTitle}>{idle ? t('Không có mục chờ xử lý') : t('Cần cập nhật số liệu')}</Text>
        <Text style={ui.caption}>{idle ? t('Đơn hàng, tồn kho và đánh giá đều ổn') : t('Đồng bộ lại để xem việc mới nhất')}</Text></View>
    </View> : items.map((item, index) => <View key={item.key}>
      {index ? <View style={[ui.separator, { marginLeft: 62 }]} /> : null}
      <Tap accessibilityRole="button" accessibilityLabel={item.label + ': ' + (stale ? t('chờ cập nhật') : count(item.value))} onPress={item.open} style={s.item}>
        <View style={[s.rank, { backgroundColor: index || stale ? IOS.fill : BRAND.orangeSoft }]}><Text style={[s.number, { color: index || stale ? IOS.secondary : BRAND.orangeInk }]}>{stale ? '—' : index + 1}</Text></View>
        <View style={ui.grow}><Text style={ui.productName}>{stale ? item.label : item.title}</Text>
          {item.hint ? <Text numberOfLines={2} style={ui.caption}>{stale ? t('Cần cập nhật số liệu') : item.hint}</Text> : null}</View>
        <Ionicons name="chevron-forward" size={16} color={IOS.tertiary} />
      </Tap>
    </View>)}
    <View style={s.action}>
      {ready && !stale ? <Tap accessibilityRole="button" onPress={() => setReviewing(true)} style={ui.primaryButton}>
        <Text style={ui.primaryText}>{t('Duyệt nhanh {count} đơn', { count: count(ready) })}</Text></Tap>
        : <Tap accessibilityRole="button" onPress={stale || !first ? () => onOpen({ kind: 'tasks' }) : first.open} style={idle ? ui.secondaryButton : ui.primaryButton}>
          <Text style={idle ? ui.secondaryText : ui.primaryText}>{idle || stale ? t('Xem tất cả') : t('Xử lý ngay')}</Text></Tap>}
    </View>
    {reviewing ? <BatchOrders reduceMotion={reduceMotion} onClose={() => setReviewing(false)} onChanged={onRefresh} /> : null}
  </View>;
}

const s = StyleSheet.create({
  notice: { paddingHorizontal: 18 },
  tile: { width: 48, height: 48, borderRadius: 16 },
  item: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, paddingHorizontal: 18 },
  rank: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  number: { fontSize: 15, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { paddingHorizontal: 18, paddingTop: 14 },
});
