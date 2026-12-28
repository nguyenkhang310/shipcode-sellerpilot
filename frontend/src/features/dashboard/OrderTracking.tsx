import { useLanguage } from '../../app/Language';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from '../../components/layout/useReducedMotion';
import { OrderDetail } from '../../api/types';
import { useTheme } from '../../theme/ThemeProvider';
import { orderActions, orderStates, orderDate } from './orderPresentation';

export function OrderTracking({ order, onAction, refreshing, onRefresh }: { order: OrderDetail; onAction: (status: string) => void; refreshing: boolean; onRefresh: () => void }) {
  const t = useLanguage();
  const actions = orderActions(t);
  const states = orderStates(t);
  const descriptions: Record<string, string> = {
    pending: t('Kiểm tra thông tin và xác nhận để chuẩn bị hàng.', 'Check order details before confirming.'), paid: t('Đóng gói sản phẩm và chuẩn bị bàn giao.', 'Pack the order for pickup.'),
    shipped: t('Đã bàn giao. Theo dõi đơn và ghi nhận khi khách nhận hàng.', 'Handed to carrier. Mark delivered once received.'), delivered: t('Đơn đã hoàn tất. Thông tin giao hàng được giữ để đối soát.', 'Completed. Shipping details are kept for reconciliation.'),
    cancelled: t('Đơn đã hủy. Không thể tiếp tục chuyển trạng thái.', 'Cancelled. No further changes possible.'), returned: t('Đơn đã hoàn hàng. Xem ghi nhận và thông tin đơn bên dưới.', 'Returned. See order history below.'),
  };
  const { IOS, BRAND, ui, isDark } = useTheme();
  const [copiedCode, setCopiedCode] = useState(''), [copyError, setCopyError] = useState('');
  useEffect(() => { setCopyError(''); }, [order.tracking_number]);
  const copyWaybill = async () => {
    setCopyError('');
    try {
      if (!await Clipboard.setStringAsync(order.tracking_number)) throw new Error('clipboard_unavailable');
      setCopiedCode(order.tracking_number);
    } catch { setCopyError('Chưa sao chép được. Bạn có thể nhấn giữ mã vận đơn để sao chép.'); }
  };
  const reduced = useReducedMotion(), appear = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    appear.setValue(reduced ? 1 : 0);
    const animation = Animated.timing(appear, { toValue: 1, duration: reduced ? 0 : 180, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    animation.start(); return () => animation.stop();
  }, [order.status, reduced, appear]);
  const state = states.find(item => item.key === order.status);
  const color = state ? isDark ? state.darkColor : state.color : IOS.secondary;
  const stages = states.slice(0, 4), current = stages.findIndex(item => item.key === order.status);
  const events = order.events || [];
  const title = (event: OrderDetail['events'][number]) => event.kind === 'initial'
    ? (states.find(item => item.key === event.to_status)?.label || event.to_status) + t(' · ghi nhận ban đầu', ' · initial record')
    : event.from_status !== event.to_status
    ? states.find(item => item.key === event.to_status)?.label || t('Cập nhật trạng thái', 'Status updated')
    : event.changed_fields.some(field => field === 'tracking_number' || field === 'shipping_carrier') ? t('Cập nhật vận đơn', 'Tracking updated')
      : event.changed_fields.every(field => field === 'note') ? t('Cập nhật ghi chú', 'Note updated') : t('Cập nhật thông tin nhận hàng', 'Delivery details updated');
  return <Animated.View testID="order-tracking" style={{ gap: 22, opacity: appear, transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [3, 0] }) }] }}>
    <View style={[s.hero, { backgroundColor: BRAND.orangeSoft, borderColor: isDark ? '#67462E' : '#F1CFB7' }]}>
      <View style={[s.statusMark, { backgroundColor: IOS.card }]}><Ionicons name={state?.icon || 'receipt-outline'} size={25} color={color} /></View>
      <View style={{ flex: 1 }}><Text style={[s.overline, { color: BRAND.orangeInk }]}>{t('TIẾN TRÌNH ĐƠN HÀNG', 'ORDER PROGRESS')}</Text><Text accessibilityLiveRegion="polite" style={[s.status, { color: IOS.label }]}>{state?.label || order.status}</Text><Text style={[ui.caption, { marginTop: 4 }]}>{descriptions[order.status] || 'Trạng thái từ gian hàng đang liên kết.'}</Text></View>
    </View>
    {current >= 0 ? <View accessibilityLabel={'Tiến trình hiện tại: ' + state?.label} style={s.progress}>{stages.map((stage, index) => <View key={stage.key} style={s.stage}>
      {index < stages.length - 1 ? <View style={[s.connector, { backgroundColor: index < current ? BRAND.orange : IOS.separator }]} /> : null}
      <View style={[s.circle, { backgroundColor: index <= current ? BRAND.orangeSoft : IOS.card, borderColor: index <= current ? BRAND.orange : IOS.separator }]}><Ionicons name={index < current ? 'checkmark' : stage.icon} size={17} color={index <= current ? BRAND.orangeInk : IOS.secondary} /></View>
      <Text style={[s.stageLabel, { color: index === current ? IOS.label : IOS.secondary, fontWeight: index === current ? '600' : '400' }]}>{[t('Đặt hàng', 'Placed'), t('Chuẩn bị', 'Packing'), t('Đang giao', 'In transit'), t('Hoàn tất', 'Complete')][index]}</Text>
    </View>)}</View> : null}
    <View style={[s.shipping, { borderColor: IOS.separator }]}><View style={ui.between}><Text style={[ui.listTitle, { flex: 1 }]}>{t('Thông tin vận chuyển', 'Shipping details')}</Text>{order.tracking_number ? <Pressable accessibilityRole="button" accessibilityLabel="Sao chép mã vận đơn" onPress={() => void copyWaybill()} style={{ minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}><Ionicons name={copiedCode === order.tracking_number ? 'checkmark' : 'copy-outline'} size={19} color={BRAND.orangeInk} /></Pressable> : null}</View>
      {order.tracking_number ? <><Text style={ui.caption}>{order.shipping_carrier}</Text><Text selectable style={[ui.productName, { fontVariant: ['tabular-nums'], letterSpacing: .5 }]}>{order.tracking_number}</Text></> : <Text style={ui.caption}>{order.editable_fields.includes('tracking_number') ? 'Chưa có mã vận đơn. Có thể bổ sung đơn vị vận chuyển và mã khi chuẩn bị hàng.' : t('Đơn chưa có mã vận đơn được lưu trong hệ thống.', 'No tracking number yet.')}</Text>}
      <Text style={[ui.caption, { fontSize: 12 }]}>{t('Trạng thái do shop cập nhật.', 'Status updated by the store.')}</Text>
      {copiedCode && copiedCode === order.tracking_number ? <Text accessibilityLiveRegion="polite" style={[ui.caption, { color: BRAND.orangeInk }]}>{t('Đã sao chép mã vận đơn', 'Tracking number copied')}</Text> : null}
      {copyError ? <Text accessibilityRole="alert" style={ui.error}>{copyError}</Text> : null}
    </View>
    <View><View style={[ui.between, { marginBottom: 15 }]}><Text style={ui.listTitle}>{t('Lịch sử cập nhật', 'Order history')}</Text><Pressable accessibilityRole="button" accessibilityLabel="Cập nhật theo dõi đơn" disabled={refreshing} onPress={onRefresh} style={s.refresh}><Ionicons name="refresh-outline" size={17} color={BRAND.orangeInk} /><Text style={{ color: BRAND.orangeInk, fontSize: 12 }}>{refreshing ? t('Đang tải…', 'Loading…') : t('Làm mới', 'Refresh')}</Text></Pressable></View>
      {[...(order.unrecorded_status_change ? [{ key: 'current', title: state?.label || order.status, date: '', detail: 'Trạng thái hiện tại. Chưa có thời điểm cập nhật.' }] : []),
        ...events.map(event => ({ key: String(event.id), title: title(event), date: event.created_at, detail: event.kind === 'initial' ? t('Thời điểm ghi nhận trạng thái ban đầu của đơn.', 'Time of the first recorded status.') : '' })),
        { key: 'created', title: t('Đơn được tạo', 'Order placed'), date: order.created_at, detail: '' }].map((event, index, all) => <View key={event.key} style={s.event}>
        <View style={s.rail}>{index < all.length - 1 ? <View style={[s.eventLine, { backgroundColor: IOS.separator }]} /> : null}<View style={[s.eventDot, { backgroundColor: index === 0 ? BRAND.orange : IOS.tertiary }]} /></View>
        <View style={{ flex: 1, paddingBottom: 20 }}><Text style={[ui.productName, { fontSize: 14 }]}>{event.title}</Text>{event.date ? <Text style={[ui.caption, { fontSize: 12, marginTop: 3 }]}>{orderDate(event.date)}</Text> : null}{event.detail ? <Text style={[ui.caption, { fontSize: 12, marginTop: 5 }]}>{event.detail}</Text> : null}</View>
      </View>)}
    </View>
    {order.allowed_statuses.length ? <View style={{ gap: 9 }}><Text style={ui.listTitle}>{t('Thao tác tiếp theo', 'Next steps')}</Text>{order.allowed_statuses.map(next => <Pressable key={next} accessibilityRole="button" accessibilityLabel={'Thực hiện ' + actions[next]} onPress={() => onAction(next)} style={[next === 'cancelled' ? ui.secondaryButton : ui.primaryButton, next !== 'cancelled' && { backgroundColor: BRAND.orangeInk }]}><Ionicons name={next === 'cancelled' ? 'close-circle-outline' : 'arrow-forward'} size={18} color={next === 'cancelled' ? IOS.red : '#FFF'} /><Text style={next === 'cancelled' ? [ui.secondaryText, { color: IOS.red }] : ui.primaryText}>{actions[next]}</Text></Pressable>)}</View> : null}
  </Animated.View>;
}

const s = StyleSheet.create({
  hero: { flexDirection: 'row', gap: 13, padding: 16, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth }, statusMark: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  overline: { fontSize: 10, lineHeight: 16, letterSpacing: .9, fontWeight: '600' }, status: { fontSize: 21, lineHeight: 29, fontWeight: '600', letterSpacing: -.5 },
  progress: { flexDirection: 'row', marginHorizontal: -8 }, stage: { flex: 1, alignItems: 'center', gap: 8 }, connector: { position: 'absolute', top: 16, left: '50%', width: '100%', height: 2 }, circle: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' }, stageLabel: { fontSize: 11, lineHeight: 16, textAlign: 'center' },
  shipping: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 15, gap: 8 }, refresh: { minHeight: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 5 },
  event: { flexDirection: 'row', gap: 12 }, rail: { width: 12, alignItems: 'center' }, eventDot: { width: 7, height: 7, borderRadius: 4, marginTop: 8 }, eventLine: { position: 'absolute', width: 1, top: 10, bottom: -10 },
});
