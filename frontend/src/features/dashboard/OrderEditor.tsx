import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Keyboard, ScrollView, Text, TextInput, View } from 'react-native';
import { OrderTracking, orderAction } from './OrderTracking';
import { EditorSheet } from './EditorSheet';
import { Segmented } from '../../components/ui/Segmented';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useReducedMotion } from '../../components/layout/useReducedMotion';
import { useFormScroll } from '../../components/layout/useFormScroll';
import { ApiError } from '../../api/client';
import { createMessageId } from '../../api/chatRequests';
import { getOrder, updateOrder } from '../../api/sellerPilot';
import { OrderChanges, OrderDetail } from '../../api/types';
import { ProductThumbnail } from '../../components/ui/ProductThumbnail';
import { useTheme } from '../../theme/ThemeProvider';
import { orderState } from './orderPresentation';

const fields = [
  ['shipping_name', 'Người nhận', 150], ['shipping_phone', 'Số điện thoại', 30],
  ['shipping_address', 'Địa chỉ nhận hàng', 500], ['shipping_carrier', 'Đơn vị vận chuyển', 80],
  ['tracking_number', 'Mã vận đơn', 80], ['note', 'Ghi chú', 500],
] as const;
type Form = Record<typeof fields[number][0], string>;

export function OrderEditor({ id, initialView = 'edit', onClose, onUpdated }: { id: number | null; initialView?: 'edit' | 'tracking'; onClose: () => void; onUpdated: (order: OrderDetail) => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, money, dateTime } = useI18n();
  const statusLabel = (value: string) => { const state = orderState(value); return state ? t(state.label) : value; };
  const reduceMotion = useReducedMotion();
  const [view, setView] = useState(initialView), [discard, setDiscard] = useState(false);
  const [syncing, setSyncing] = useState(false), [syncError, setSyncError] = useState('');
  const formScroll = useFormScroll();
  const [order, setOrder] = useState<OrderDetail | null>(null), [loading, setLoading] = useState(false);
  const [form, setForm] = useState<Form>({ shipping_name: '', shipping_phone: '', shipping_address: '', shipping_carrier: '', tracking_number: '', note: '' });
  const [status, setStatus] = useState(''), [review, setReview] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [conflict, setConflict] = useState(false), [reload, setReload] = useState(0);
  const saving = useRef(false), operation = useRef<{ fingerprint: string; id: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setOrder(null); setError(''); setSyncError(''); setDiscard(false); setView(initialView); setConflict(false); setReview(false); operation.current = null;
    if (id === null) { setLoading(false); return; }
    setLoading(true);
    getOrder(id, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      setOrder(data); setStatus(data.status);
      setForm(Object.fromEntries(fields.map(([field]) => [field, data[field] || ''])) as Form);
    }).catch(e => { if (!controller.signal.aborted) setError(e instanceof ApiError ? e.message : t('Chưa tải được chi tiết đơn hàng.')); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, reload, initialView]);
  useEffect(() => { formScroll.scroll.ref.current?.scrollTo({ y: 0, animated: false }); }, [review, view]);
  const changes: OrderChanges = {};
  if (order) {
    for (const [field] of fields) if (order.editable_fields.includes(field) && form[field] !== (order[field] || '') && form[field].trim() !== (order[field] || '')) changes[field] = form[field].trim();
    if (status !== order.status) changes.status = status as OrderChanges['status'];
  }
  const changed = Object.keys(changes).length > 0;
  useEffect(() => {
    if (id === null || !order || changed || busy || review || conflict) return;
    let alive = true, controller: AbortController | null = null;
    const refresh = async () => {
      if (controller || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      controller = new AbortController(); setSyncing(true);
      try {
        const { data } = await getOrder(id, controller.signal);
        if (!alive) return;
        setOrder(previous => previous?.version === data.version ? previous : data); setStatus(data.status);
        setForm(Object.fromEntries(fields.map(([field]) => [field, data[field] || ''])) as Form); setSyncError('');
      } catch (e) { if (alive && !controller.signal.aborted) setSyncError(e instanceof ApiError ? e.message : t('Chưa cập nhật được trạng thái mới.')); }
      finally { controller = null; if (alive) setSyncing(false); }
    };
    const timer = setInterval(() => void refresh(), 8000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { alive = false; clearInterval(timer); listener.remove(); controller?.abort(); setSyncing(false); };
  }, [id, Boolean(order), changed, busy, review, conflict]);
  const close = () => { if (!saving.current) { if (changed) setDiscard(true); else onClose(); } };
  const inspect = () => {
    if (!order || !changed || conflict) return;
    for (const [field, label] of fields) {
      if (!(field in changes) || field === 'note' || field === 'shipping_carrier' || field === 'tracking_number') continue;
      if (!form[field].trim() || field === 'shipping_address' && form[field].trim().length < 5) { setError(t('Vui lòng kiểm tra: {field}.', { field: t(label) })); return; }
    }
    if ('shipping_phone' in changes && (!/^\+?[\d ()-]+$/.test(form.shipping_phone.trim()) || !/^\d{8,15}$/.test(form.shipping_phone.replace(/\D/g, '')))) {
      setError(t('Số điện thoại cần từ 8 đến 15 chữ số.')); return;
    }
    if (('shipping_carrier' in changes || 'tracking_number' in changes) && Boolean(form.shipping_carrier.trim()) !== Boolean(form.tracking_number.trim())) { setError(t('Nhập cả đơn vị vận chuyển và mã vận đơn, hoặc xóa cả hai.')); return; }
    if ('tracking_number' in changes && form.tracking_number.trim() && !/^[A-Za-z0-9][A-Za-z0-9._/-]{2,79}$/.test(form.tracking_number.trim())) { setError(t('Mã vận đơn cần 3–80 ký tự chữ/số hoặc dấu . _ / -.')); return; }
    formScroll.release(); Keyboard.dismiss(); setError(''); setReview(true);
  };
  const save = async () => {
    if (!order || saving.current || !changed || conflict) return;
    const fingerprint = JSON.stringify([order.version, changes]);
    if (operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, id: createMessageId() };
    saving.current = true; setBusy(true); setError('');
    try {
      const result = await updateOrder(order.id, changes, order.version, operation.current.id);
      onUpdated(result.data); onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Chưa lưu được đơn hàng. Bạn có thể thử lại.'));
      if (e instanceof ApiError && e.status === 409) setConflict(true);
    } finally { saving.current = false; setBusy(false); }
  };
  const cancelling = changes.status === 'cancelled';
  const footer = order && (view === 'edit' || review || discard) ? discard ? <>
    <Text style={ui.productName}>{t('Bỏ thay đổi chưa lưu của đơn này?')}</Text>
    <View style={ui.row}>
      <Tap accessibilityRole="button" onPress={() => setDiscard(false)} style={[ui.secondaryButton, { flex: 1 }]}><Text style={ui.secondaryText}>{t('Tiếp tục sửa')}</Text></Tap>
      <Tap accessibilityRole="button" onPress={onClose} style={[ui.secondaryButton, ui.dangerButton, { flex: 1 }]}><Text style={[ui.secondaryText, ui.dangerText]}>{t('Bỏ thay đổi')}</Text></Tap>
    </View></> : <View style={ui.row}>
    {review ? <Tap accessibilityRole="button" disabled={busy} onPress={() => { setReview(false); setError(''); }} style={[ui.secondaryButton, { flex: 1 }]}><Text style={ui.secondaryText}>{t('Chỉnh lại')}</Text></Tap> : null}
    <Tap accessibilityRole="button" accessibilityState={{ disabled: !changed || busy || conflict }} disabled={!changed || busy || conflict} onPress={review ? () => void save() : inspect}
      style={[ui.primaryButton, { flex: 1.5, opacity: !changed || conflict ? .4 : 1 }, review && cancelling && ui.dangerButton]}>
      {busy ? <ActivityIndicator color={cancelling ? IOS.red : BRAND.onOrange} /> : <Text style={[ui.primaryText, review && cancelling && ui.dangerText]}>{review ? cancelling ? t('Xác nhận hủy đơn') : t('Xác nhận lưu') : t('Xem thay đổi')}</Text>}
    </Tap>
  </View> : null;
  return <EditorSheet visible={id !== null} title={review ? t('Xem lại thay đổi') : t('Đơn #{id}', { id: id ?? '' })}
    subtitle={order ? statusLabel(order.status) + ' · ' + t('Đặt {time}', { time: dateTime(order.created_at) }) : ''} closeLabel={t('Đóng chi tiết đơn hàng')} backdropLabel={t('Đóng chi tiết đơn')}
    busy={busy} reduceMotion={reduceMotion} onClose={close} form={formScroll} footer={footer}
    header={order && !review ? <Segmented label={t('Nội dung đơn hàng')} role="tab" disabled={busy || changed} value={view} style={{ marginHorizontal: 20, marginBottom: 12 }}
      options={[['tracking', t('Theo dõi')], ['edit', t('Thông tin & xử lý')]]}
      onChange={next => { formScroll.release(); Keyboard.dismiss(); setView(next); setError(''); }} /> : null}>
    {loading ? <ActivityIndicator style={{ margin: 30 }} color={BRAND.orangeInk} /> : null}
    {order && !review && view === 'tracking' ? <OrderTracking order={order} refreshing={syncing} onRefresh={() => setReload(value => value + 1)} onAction={next => { if (!order.allowed_statuses.includes(next)) return; formScroll.release(); setStatus(next); setView('edit'); setReview(true); setError(''); }} /> : null}
    {syncError && view === 'tracking' ? <Text accessibilityRole="alert" style={ui.error}>{tr(syncError)}</Text> : null}
    {order && !review && view === 'edit' ? <>
      <View style={[ui.card, { gap: 14 }]}>{order.items.map(item => <View key={item.id} style={ui.row}>
        <ProductThumbnail uri={item.image_url} size={52} radius={15} label={item.name || t('Sản phẩm')} />
        <View style={ui.grow}><Text style={ui.productName}>{item.name || t('Sản phẩm không còn trong danh mục')}</Text><Text style={ui.caption}>{item.variant_title || item.sku} · {`${item.quantity}\u00a0×\u00a0${money(item.price_vnd)}`}</Text></View>
      </View>)}<View style={[ui.between, { borderTopWidth: 1, borderColor: IOS.separator, paddingTop: 13 }]}><Text style={[ui.caption, { flexShrink: 1 }]}>{t('Tổng thanh toán')}</Text><Text style={[ui.orderAmount, { flexShrink: 1 }]}>{money(order.total_vnd)}</Text></View></View>
      {order.allowed_statuses.length ? <View style={[ui.card, { gap: 4, paddingBottom: 8 }]}><Text style={ui.listTitle}>{t('Xử lý đơn hàng')}</Text>{order.allowed_statuses.map((next, index) => {
        const cancel = next === 'cancelled', checked = status === next;
        return <Tap key={next} accessibilityRole="radio" accessibilityLabel={t(orderAction(next))} accessibilityState={{ checked }} aria-checked={checked} disabled={busy} onPress={() => { setStatus(checked ? order.status : next); setError(''); }}
          style={[ui.between, { minHeight: 52, borderTopWidth: index ? 1 : 0, borderColor: IOS.separator }]}>
          <Text style={[ui.productName, { flex: 1 }, cancel && ui.dangerText]}>{t(orderAction(next))}</Text><Ionicons name={checked ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={checked ? cancel ? IOS.red : BRAND.orange : IOS.tertiary} /></Tap>;
      })}</View> : null}
      <View style={[ui.card, { gap: 16 }]}>{fields.map(([field, label, maxLength]) => <View key={field} style={{ gap: 7 }}><Text style={ui.fieldLabel}>{t(label)}</Text>
        {field === 'shipping_carrier' && order.editable_fields.includes(field) && order.shipping_carriers?.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0 }}>{order.shipping_carriers.map(carrier => { const chosen = form.shipping_carrier === carrier; return <Tap key={carrier} accessibilityRole="button" accessibilityLabel={t('Chọn {name}', { name: carrier })} accessibilityState={{ selected: chosen }} disabled={busy} onPress={() => { setForm(previous => ({ ...previous, shipping_carrier: carrier })); setError(''); }} style={[ui.orderChip, { backgroundColor: IOS.raised }, chosen && ui.orderChipSelected]}><Text style={[ui.orderChipText, chosen && ui.orderChipTextSelected]}>{carrier}</Text></Tap>; })}</ScrollView> : null}
        {order.editable_fields.includes(field) ? <TextInput autoCorrect={false} {...formScroll.field} accessibilityLabel={t(label)} editable={!busy} value={form[field]} onChangeText={value => { setForm(previous => ({ ...previous, [field]: value })); setError(''); }} maxLength={maxLength} keyboardType={field === 'shipping_phone' ? 'phone-pad' : 'default'} multiline={field === 'note' || field === 'shipping_address'} style={[ui.field, field === 'note' || field === 'shipping_address' ? { minHeight: 84, maxHeight: 140 } : { minHeight: 50 }]} /> : <Text selectable style={ui.productName}>{order[field] || '—'}</Text>}
      </View>)}</View>
    </> : order && review ? <View style={[ui.card, { gap: 18 }]}>{Object.entries(changes).map(([field, value]) => {
      const label = fields.find(([key]) => key === field)?.[1];
      return <View key={field} style={{ gap: 4 }}><Text style={ui.fieldLabel}>{label ? t(label) : t('Trạng thái')}</Text>
        <Text style={[ui.caption, { textDecorationLine: 'line-through' }]}>{field === 'status' ? statusLabel(order.status) : order[field as keyof Form] || '—'}</Text>
        <Text style={[ui.productName, { fontWeight: '600' }]}>{field === 'status' ? statusLabel(String(value)) : value || t('Xóa nội dung')}</Text></View>;
    })}{cancelling ? <Text style={ui.caption}>{t('Hàng trong đơn sẽ được hoàn về kho. Thao tác này không thực hiện hoàn tiền qua ngân hàng.')}</Text> : null}</View> : null}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{tr(error)}</Text> : null}
    {conflict || !order && !loading ? <Tap accessibilityRole="button" onPress={() => setReload(value => value + 1)} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Tải lại chi tiết')}</Text></Tap> : null}
  </EditorSheet>;
}
