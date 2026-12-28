import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Keyboard, RefreshControl, ScrollView, ScrollViewInstance, StyleSheet, Text, TextInput, View } from 'react-native';
import { useBottomInset, useWideLayout } from '../../components/layout/useLayout';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { ApiError } from '../../api/client';
import { ProductThumbnail } from '../../components/ui/ProductThumbnail';
import { getOrders } from '../../api/sellerPilot';
import { StoreOrder } from '../../api/types';
import { useTheme } from '../../theme/ThemeProvider';
import { ORDER_STATES, orderState, orderTone } from './orderPresentation';
import { OrderEditor } from './OrderEditor';
import { OrderFeedback } from './OrderFeedback';

const PAYMENT_STATES = { paid: 'Đã thanh toán', unpaid: 'Chưa thanh toán', initiated: 'Đang xử lý', failed: 'Thất bại', cancelled: 'Đã hủy' } as const;

export function OrdersPanel({ initialStatus = 'all', embedded, active = true, onChanged, revision = 0 }: {
  initialStatus?: string; embedded: boolean; active?: boolean; onStore: (path: string) => void; onChanged?: () => void; revision?: number;
}) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, count, money, dateTime } = useI18n();
  const wide = useWideLayout(), bottomInset = useBottomInset();
  const [query, setQuery] = useState(''), [status, setStatus] = useState(initialStatus);
  const [items, setItems] = useState<StoreOrder[]>([]), [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false), [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [detailView, setDetailView] = useState<'tracking' | 'edit'>('edit');
  const [statusCounts, setStatusCounts] = useState<Record<string, number> | null>(null);
  const [feedback, setFeedback] = useState('');
  const scrollPosition = useRef(0);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null), visibleCount = useRef(0);
  visibleCount.current = items.length;
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState(''), [expanded, setExpanded] = useState<number | null>(null);
  const request = useRef<AbortController | null>(null), failedOffset = useRef(0);
  const list = useRef<FlatList<StoreOrder>>(null);
  const filters = useRef<ScrollViewInstance>(null);
  const chipPositions = useRef<Record<string, number>>({});
  const cacheKey = useRef(''), loadedAt = useRef(0);
  const loadedRevision = useRef(revision);
  const pending = useRef(false);
  const key = status + ':' + query.trim();
  const load = useCallback(async (offset: number, pull = false, background = false) => {
    if (background && (pending.current || visibleCount.current > 20 || scrollPosition.current > 60)) return;
    if (offset > 0 && pending.current) return;
    request.current?.abort();
    pending.current = true;
    const controller = new AbortController(); request.current = controller;
    failedOffset.current = offset; if (!background) { setError(''); setLoading(offset === 0); setLoadingMore(offset > 0); setRefreshing(pull); }
    try {
      const { data } = await getOrders(status, query.trim(), offset, controller.signal);
      if (controller.signal.aborted) return;
      setItems(previous => offset ? [...previous, ...data.items.filter(item => !previous.some(old => old.id === item.id))] : data.items);
      setTotal(data.total); setStatusCounts(data.status_counts || null); setError(''); cacheKey.current = key; loadedAt.current = Date.now();
      loadedRevision.current = revision;
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof ApiError ? e.message : 'Chưa tải được đơn hàng. Vui lòng thử lại.');
    } finally {
      if (!controller.signal.aborted) { pending.current = false; setLoading(false); setLoadingMore(false); setRefreshing(false); }
    }
  }, [status, query, key, revision]);
  useEffect(() => { setStatus(initialStatus); }, [initialStatus]);
  useEffect(() => {
    if (!active) { request.current?.abort(); pending.current = false; setLoading(false); setLoadingMore(false); setRefreshing(false); return; }
    if (cacheKey.current !== key) {
      setItems([]); setTotal(null); setStatusCounts(null); setExpanded(null); setError(''); setLoading(true);
      list.current?.scrollToOffset({ offset: 0, animated: false });
    } else if (Date.now() - loadedAt.current < 60_000 && loadedRevision.current === revision) return;
    const timer = setTimeout(() => void load(0), query ? 250 : 0);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [active, key, load, revision]);
  useEffect(() => () => { request.current?.abort(); if (feedbackTimer.current) clearTimeout(feedbackTimer.current); }, []);
  useEffect(() => {
    if (!active || editingId !== null) return;
    const poll = () => { if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') void load(0, false, true); };
    const timer = setInterval(poll, 10000);
    const listener = AppState.addEventListener('change', value => { if (value === 'active') poll(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, [active, editingId, load]);
  const showFeedback = (message: string) => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    setFeedback(message); feedbackTimer.current = setTimeout(() => setFeedback(''), 2800);
  };
  const openDetail = (id: number, view: 'tracking' | 'edit') => { Keyboard.dismiss(); setDetailView(view); setEditingId(id); };
  const chooseStatus = (next: string) => {
    if (next === status) return;
    Keyboard.dismiss(); setStatus(next);
    filters.current?.scrollTo({ x: Math.max(0, (chipPositions.current[next] || 0) - 22), animated: true });
  };
  const renderOrder = ({ item }: { item: StoreOrder }) => {
    const state = orderState(item.status), tone = orderTone(item.status, IOS);
    const first = item.items?.[0], open = expanded === item.id;
    const closed = ['delivered', 'cancelled', 'returned'].includes(item.status);
    const line = (label: string, value: string) => <View style={ui.detailLine}><Text style={ui.caption}>{label}</Text><Text style={[ui.productName, { fontSize: 15 }]}>{value}</Text></View>;
    return <View style={[ui.listCard, wide && s.column]} testID={'order-card-' + item.id}>
      <Tap accessibilityRole="button" accessibilityLabel={t('Chi tiết đơn #{id}', { id: item.id })} accessibilityState={{ expanded: open }} onPress={() => { Keyboard.dismiss(); setExpanded(open ? null : item.id); }} style={{ gap: 14 }}>
        <View style={[ui.between, { flexWrap: 'wrap' }]}><Text style={ui.listTitle}>{t('Đơn #{id}', { id: item.id })}</Text><View style={[ui.orderStatus, { backgroundColor: tone.soft }]}><Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '600', color: tone.color }}>{state ? t(state.label) : item.status}</Text></View></View>
        <View style={[ui.row, { gap: 14 }]}>
          <ProductThumbnail uri={first?.image_url} size={56} radius={16} label={first?.name ? t('Ảnh {name}', { name: first.name }) : t('Ảnh sản phẩm trong đơn')} />
          <View style={ui.grow}><Text numberOfLines={1} style={ui.productName}>{item.customer_name || t('Khách hàng')}</Text><Text numberOfLines={1} style={ui.productMeta}>{first?.name || t('Đơn hàng tại shop')}</Text><Text style={ui.productMeta}>{dateTime(item.created_at)}</Text></View>
        </View>
        <View style={ui.between}><Text style={[ui.caption, { flexShrink: 1 }]}>{t('{count} sản phẩm', { count: count(item.quantity || 0) })}</Text><View style={[ui.row, { gap: 8, flexShrink: 0 }]}><Text style={ui.orderAmount}>{money(item.total_vnd)}</Text><Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={IOS.secondary} /></View></View>
      </Tap>
      {open ? <View style={{ gap: 10, padding: 14, borderRadius: 18, backgroundColor: IOS.raised }}>
        {(item.items || []).map(entry => <View key={entry.id} style={{ gap: 2, marginBottom: 6 }}><Text style={[ui.productName, { fontSize: 15 }]}>{entry.name || t('Sản phẩm không còn trong danh mục')}</Text>{entry.variant_title ? <Text style={ui.caption}>{entry.variant_title}</Text> : null}<View style={ui.between}><Text style={[ui.caption, ui.grow]} selectable>{entry.sku || '—'}</Text><Text style={ui.caption}>{entry.quantity} × {money(entry.price_vnd)}</Text></View></View>)}
        {!item.items?.length ? <Text style={ui.caption}>{t('Chưa có chi tiết sản phẩm.')}</Text> : null}
        {item.shipping_fee !== null ? line(t('Phí vận chuyển'), money(item.shipping_fee)) : null}
        {item.discount_amount ? line(t('Giảm giá'), '−' + money(item.discount_amount)) : null}
        {item.payment_method ? line(t('Thanh toán'), item.payment_method === 'COD' ? t('Khi nhận hàng') : item.payment_method) : null}
        {item.payment_status ? line(t('Trạng thái thanh toán'), item.payment_status in PAYMENT_STATES ? t(PAYMENT_STATES[item.payment_status as keyof typeof PAYMENT_STATES]) : item.payment_status) : null}
      </View> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Tap accessibilityRole="button" accessibilityLabel={t('Theo dõi đơn #{id}', { id: item.id })} onPress={() => openDetail(item.id, 'tracking')} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8 }]}><Text style={ui.secondaryText}>{t('Theo dõi')}</Text></Tap>
        <Tap accessibilityRole="button" accessibilityLabel={t('Quản lý đơn #{id}', { id: item.id })} onPress={() => openDetail(item.id, 'edit')} style={[closed ? ui.secondaryButton : ui.primaryButton, { flex: 1.2, minHeight: 48, paddingHorizontal: 8 }]}><Text style={[closed ? ui.secondaryText : ui.primaryText, { fontSize: 15 }]}>{closed ? t('Thông tin đơn') : t('Xử lý đơn')}</Text></Tap>
      </View>
    </View>;
  };
  const allCount = statusCounts && Object.values(statusCounts).reduce((sum, value) => sum + value, 0);
  const content = wide && { width: '100%' as const, maxWidth: 1180, paddingHorizontal: 32, alignSelf: 'center' as const };
  return <View style={{ flex: 1, minHeight: 0 }}>
    <View style={content}>
      <View style={[ui.search, { marginBottom: 10, flexShrink: 0 }, wide && { marginHorizontal: 0 }]}><Ionicons name="search" size={19} color={IOS.secondary} /><TextInput accessibilityLabel={t('Tìm đơn hàng')} style={ui.searchInput} value={query} onChangeText={setQuery} placeholder={t('Mã đơn hoặc tên người mua')} placeholderTextColor={IOS.secondary} autoCorrect={false} maxLength={200} returnKeyType="search" onSubmitEditing={Keyboard.dismiss} />{query ? <Tap accessibilityRole="button" accessibilityLabel={t('Xóa tìm kiếm đơn hàng')} onPress={() => setQuery('')} style={ui.circleButton}><Ionicons name="close-circle" size={20} color={IOS.tertiary} /></Tap> : null}</View>
      <View testID="order-filters" style={{ flexShrink: 0, paddingBottom: 10 }}><ScrollView ref={filters} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: wide ? 0 : 20, gap: 8, alignItems: 'center' }} style={{ flexGrow: 0, flexShrink: 0 }}>
        {([{ key: 'all', label: 'Tất cả' }, ...ORDER_STATES] as const).map(state => {
          const selected = state.key === status;
          return <Tap key={state.key} accessibilityRole="button" accessibilityLabel={t(state.label)} accessibilityState={{ selected }} onLayout={e => { chipPositions.current[state.key] = e.nativeEvent.layout.x; }} onPress={() => chooseStatus(state.key)} style={[ui.orderChip, selected && ui.orderChipSelected]}>
            <Text style={[ui.orderChipText, selected && ui.orderChipTextSelected]}>{t(state.label)}{statusCounts ? <Text style={{ fontWeight: '400', color: selected ? IOS.tertiary : IOS.secondary }}>{'  ' + count(state.key === 'all' ? allCount || 0 : statusCounts[state.key] || 0)}</Text> : null}</Text></Tap>;
        })}
      </ScrollView></View>
    </View>
    <FlatList onScroll={event => { scrollPosition.current = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={64} ref={list} testID="orders-list" key={wide ? 'grid' : 'list'} numColumns={wide ? 2 : 1} columnWrapperStyle={wide ? s.columns : undefined} data={items} keyExtractor={item => String(item.id)} renderItem={renderOrder} extraData={[expanded, t]} style={{ flex: 1 }} contentContainerStyle={[ui.sheetScroll, content, { paddingBottom: embedded ? bottomInset : 24 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" initialNumToRender={8} maxToRenderPerBatch={6} windowSize={7}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(0, true)} tintColor={BRAND.orangeInk} />}
      ListHeaderComponent={<Text style={[ui.caption, { marginBottom: 10, marginLeft: 6 }]}>{total === null ? t('Đang tải đơn hàng…') : t('{count} đơn hàng', { count: count(total) })}</Text>}
      ListEmptyComponent={!loading && !error ? <View style={ui.center}><Ionicons name="receipt-outline" size={36} color={IOS.tertiary} /><Text style={ui.loadingText}>{t('Không tìm thấy đơn hàng')}</Text></View> : undefined}
      ListFooterComponent={<>{error ? <View style={ui.errorCard}><Text style={ui.error}>{tr(error)}</Text><Tap accessibilityRole="button" onPress={() => void load(failedOffset.current)} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Thử lại')}</Text></Tap></View> : null}{loading && !items.length || loadingMore ? <ActivityIndicator color={BRAND.orangeInk} style={{ margin: 24 }} /> : !error && total !== null && items.length < total ? <Tap accessibilityRole="button" onPress={() => void load(items.length)} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Xem thêm đơn hàng')}</Text></Tap> : null}</>}
    />
    <OrderFeedback message={feedback} bottom={embedded ? bottomInset : 12} />
    <OrderEditor id={editingId} initialView={detailView} onClose={() => setEditingId(null)} onUpdated={updated => {
      setItems(previous => previous.flatMap(item => item.id !== updated.id ? [item] : status !== 'all' && updated.status !== status ? [] : [{ ...item, status: updated.status, customer_name: updated.shipping_name || item.customer_name, payment_status: updated.payment_status }]));
      loadedAt.current = 0; void load(0); onChanged?.();
      const state = orderState(updated.status);
      showFeedback(t('Đơn #{id}', { id: updated.id }) + ' · ' + (state ? t(state.label) : t('Đã lưu')));
    }} />
  </View>;
}

const s = StyleSheet.create({
  columns: { gap: 14, alignItems: 'flex-start' },
  // An odd last card keeps the width of one column.
  column: { flexGrow: 0, flexShrink: 1, flexBasis: '50%' },
});
