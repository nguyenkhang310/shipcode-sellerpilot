import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { useNarrowLayout } from '../../components/layout/useLayout';
import { useReducedMotion } from '../../components/layout/useReducedMotion';
import { Tap } from '../../components/ui/Tap';
import { OrderDetail } from '../../api/types';
import { useI18n } from '../../i18n/LanguageProvider';
import type { Message } from '../../i18n/translate';
import { useTheme } from '../../theme/ThemeProvider';
import { ORDER_STATES, orderState, orderTone } from './orderPresentation';

const ACTIONS: Record<string, Message> = { paid: 'Xác nhận đơn', shipped: 'Bàn giao vận chuyển', delivered: 'Đã giao thành công', cancelled: 'Hủy đơn' };
export const orderAction = (status: string): Message => ACTIONS[status] || 'Cập nhật trạng thái';
const descriptions: Record<string, Message> = {
  pending: 'Kiểm tra thông tin và xác nhận để chuẩn bị hàng.', paid: 'Đóng gói sản phẩm và chuẩn bị bàn giao.',
  shipped: 'Đã bàn giao. Theo dõi đơn và ghi nhận khi khách nhận hàng.', delivered: 'Đơn đã hoàn tất. Thông tin giao hàng được giữ để đối soát.',
  cancelled: 'Đơn đã hủy. Không thể tiếp tục chuyển trạng thái.', returned: 'Đơn đã hoàn hàng. Xem ghi nhận và thông tin đơn bên dưới.',
};
const STAGES = ['Đặt hàng', 'Chuẩn bị', 'Đang giao', 'Hoàn tất'] as const;

export function OrderTracking({ order, onAction, refreshing, onRefresh }: { order: OrderDetail; onAction: (status: string) => void; refreshing: boolean; onRefresh: () => void }) {
  const { IOS, BRAND, ui } = useTheme();
  const narrow = useNarrowLayout();
  const { t, dateTime } = useI18n();
  const [copiedCode, setCopiedCode] = useState(''), [copyError, setCopyError] = useState(false);
  useEffect(() => { setCopyError(false); }, [order.tracking_number]);
  const copyWaybill = async () => {
    setCopyError(false);
    try {
      if (!await Clipboard.setStringAsync(order.tracking_number)) throw new Error('clipboard_unavailable');
      setCopiedCode(order.tracking_number);
    } catch { setCopyError(true); }
  };
  const reduced = useReducedMotion(), appear = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    appear.setValue(reduced ? 1 : 0);
    const animation = Animated.timing(appear, { toValue: 1, duration: reduced ? 0 : 180, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    animation.start(); return () => animation.stop();
  }, [order.status, reduced, appear]);
  const tone = orderTone(order.status, IOS), state = orderState(order.status);
  const statusLabel = (status: string) => { const found = orderState(status); return found ? t(found.label) : status; };
  const current = ORDER_STATES.slice(0, 4).findIndex(item => item.key === order.status);
  const events = order.events || [];
  const title = (event: OrderDetail['events'][number]) => event.kind === 'initial'
    ? statusLabel(event.to_status) + ' · ' + t('ghi nhận ban đầu')
    : event.from_status !== event.to_status ? orderState(event.to_status) ? statusLabel(event.to_status) : t('Cập nhật trạng thái')
      : event.changed_fields.some(field => field === 'tracking_number' || field === 'shipping_carrier') ? t('Cập nhật vận đơn')
        : event.changed_fields.every(field => field === 'note') ? t('Cập nhật ghi chú') : t('Cập nhật thông tin nhận hàng');
  const copied = Boolean(copiedCode) && copiedCode === order.tracking_number;
  return <Animated.View testID="order-tracking" style={{ gap: 12, opacity: appear, transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [3, 0] }) }] }}>
    <View style={ui.card}>
      <View style={[ui.row, { gap: 14 }]}>
        <View style={[ui.iconTile, { width: 50, height: 50, borderRadius: 17, backgroundColor: tone.soft }]}><Ionicons name={state?.icon || 'receipt-outline'} size={25} color={tone.color} /></View>
        <View style={ui.grow}><Text accessibilityLiveRegion="polite" style={[ui.listTitle, { fontSize: 20, lineHeight: 26 }]}>{statusLabel(order.status)}</Text><Text style={ui.caption}>{order.status in descriptions ? t(descriptions[order.status]!) : t('Trạng thái từ gian hàng đang liên kết.')}</Text></View>
      </View>
      {current >= 0 ? <View accessible accessibilityLabel={t('Tiến trình hiện tại: {status}', { status: statusLabel(order.status) })} style={s.progress}>{STAGES.map((stage, index) => <View key={stage} style={{ flex: 1, gap: 8 }}>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: index <= current ? BRAND.orange : IOS.fill }} />
        <Text numberOfLines={2} style={{ fontSize: narrow ? 12 : 13, lineHeight: 17, color: index === current ? IOS.label : IOS.secondary, fontWeight: index === current ? '600' : '400' }}>{t(stage)}</Text>
      </View>)}</View> : null}
    </View>
    <View style={[ui.card, { gap: 4 }]}>
      <View style={[ui.between, { minHeight: 44 }]}><Text style={[ui.listTitle, { flex: 1 }]}>{t('Thông tin vận chuyển')}</Text>{order.tracking_number ? <Tap accessibilityRole="button" accessibilityLabel={t('Sao chép mã vận đơn')} onPress={() => void copyWaybill()} style={ui.circleButton}><Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={19} color={BRAND.orangeInk} /></Tap> : null}</View>
      {order.tracking_number ? <><Text style={ui.caption}>{order.shipping_carrier}</Text><Text selectable style={[ui.productName, { fontVariant: ['tabular-nums'], letterSpacing: .4 }]}>{order.tracking_number}</Text></>
        : <Text style={ui.caption}>{order.editable_fields.includes('tracking_number') ? t('Chưa có mã vận đơn. Có thể bổ sung đơn vị vận chuyển và mã khi chuẩn bị hàng.') : t('Đơn chưa có mã vận đơn được lưu trong hệ thống.')}</Text>}
      <Text style={[ui.caption, { fontSize: 13 }]}>{t('Trạng thái do shop cập nhật.')}</Text>
      {copied ? <Text accessibilityLiveRegion="polite" style={[ui.caption, { color: BRAND.orangeInk }]}>{t('Đã sao chép mã vận đơn')}</Text> : null}
      {copyError ? <Text accessibilityRole="alert" style={ui.error}>{t('Chưa sao chép được. Bạn có thể nhấn giữ mã vận đơn để sao chép.')}</Text> : null}
    </View>
    <View style={[ui.card, { paddingBottom: 0 }]}>
      <View style={[ui.between, { marginBottom: 8 }]}><Text style={ui.listTitle}>{t('Lịch sử cập nhật')}</Text><Tap accessibilityRole="button" accessibilityLabel={t('Cập nhật theo dõi đơn')} disabled={refreshing} onPress={onRefresh} style={ui.link}><Text style={ui.linkText}>{refreshing ? t('Đang tải…') : t('Làm mới')}</Text></Tap></View>
      {[...(order.unrecorded_status_change ? [{ key: 'current', title: statusLabel(order.status), date: '', detail: t('Trạng thái hiện tại. Chưa có thời điểm cập nhật.') }] : []),
        ...events.map(event => ({ key: String(event.id), title: title(event), date: event.created_at, detail: event.kind === 'initial' ? t('Thời điểm ghi nhận trạng thái ban đầu của đơn.') : '' })),
        { key: 'created', title: t('Đơn được tạo'), date: order.created_at, detail: '' }].map((event, index, all) => <View key={event.key} style={{ flexDirection: 'row', gap: 14 }}>
        <View style={{ width: 11, alignItems: 'center' }}>{index < all.length - 1 ? <View style={[s.eventLine, { backgroundColor: IOS.separator }]} /> : null}<View style={[s.eventDot, { backgroundColor: index === 0 ? BRAND.orange : IOS.tertiary }]} /></View>
        <View style={{ flex: 1, paddingBottom: 18 }}><Text style={[ui.productName, { fontSize: 15 }]}>{event.title}</Text>{event.date ? <Text style={[ui.caption, { fontSize: 13 }]}>{dateTime(event.date)}</Text> : null}{event.detail ? <Text style={[ui.caption, { fontSize: 13 }]}>{event.detail}</Text> : null}</View>
      </View>)}
    </View>
    {order.allowed_statuses.length ? <View style={{ gap: 10, marginTop: 8 }}>{order.allowed_statuses.map(next => { const cancel = next === 'cancelled'; return <Tap key={next} accessibilityRole="button" accessibilityLabel={t('Thực hiện {action}', { action: t(orderAction(next)) })} onPress={() => onAction(next)} style={cancel ? [ui.secondaryButton, ui.dangerButton] : ui.primaryButton}><Text style={cancel ? [ui.secondaryText, ui.dangerText] : ui.primaryText}>{t(orderAction(next))}</Text></Tap>; })}</View> : null}
  </Animated.View>;
}

const s = StyleSheet.create({
  progress: { flexDirection: 'row', gap: 6, marginTop: 18 },
  eventDot: { width: 9, height: 9, borderRadius: 5, marginTop: 7 }, eventLine: { position: 'absolute', width: 1, top: 12, bottom: -10 },
});
