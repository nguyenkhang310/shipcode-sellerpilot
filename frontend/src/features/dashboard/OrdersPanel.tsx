import { useLanguage } from '../../app/Language';
import { dockContentInset } from '../../components/layout/dockGeometry';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Keyboard, Pressable, RefreshControl, ScrollView, ScrollViewInstance, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../../api/client';
import { ProductThumbnail } from '../../components/ui/ProductThumbnail';
import { getOrders } from '../../api/sellerPilot';
import { StoreOrder } from '../../api/types';
import { useTheme } from '../../theme/ThemeProvider';
import { count, money } from './formatters';
import { orderStates, orderDate } from './orderPresentation';
import { OrderEditor } from './OrderEditor';
import { OrderFeedback } from './OrderFeedback';

export function OrdersPanel({ initialStatus = 'all', embedded, active = true, onChanged, revision = 0 }: {
  initialStatus?: string; embedded: boolean; active?: boolean; onStore: (path: string) => void; onChanged?: () => void; revision?: number;
}) {
  const t = useLanguage();
  const states = orderStates(t);
  const { ui, IOS, BRAND, isDark } = useTheme();
  const insets = useSafeAreaInsets();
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
    const state = states.find(entry => entry.key === item.status);
    const color = state ? isDark ? state.darkColor : state.color : IOS.secondary;
    const first = item.items?.[0], open = expanded === item.id;
    return <View style={ui.orderCard} testID={'order-card-' + item.id}>
      <Pressable accessibilityRole="button" accessibilityLabel={'Chi tiết đơn #' + item.id} accessibilityState={{ expanded: open }} onPress={() => { Keyboard.dismiss(); setExpanded(open ? null : item.id); }} style={({ pressed }) => [ui.orderSummary, pressed && { opacity: .7 }]}>
        <View style={[ui.between, { flexWrap: 'wrap' }]}><Text style={ui.listTitle}>{t('Đơn #', 'Order #')}{item.id}</Text><View style={[ui.orderStatus, { backgroundColor: color + '14' }]}><View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: color }} /><Text style={{ fontSize: 12, fontWeight: '600', color }}>{state?.label || item.status}</Text></View></View>
        <View style={ui.row}>
          <ProductThumbnail uri={first?.image_url} size={48} radius={12} label={first?.name ? 'Ảnh ' + first.name : 'Ảnh sản phẩm trong đơn'} />
          <View style={ui.grow}><Text numberOfLines={1} style={ui.productName}>{item.customer_name || 'Khách hàng'}</Text><Text numberOfLines={1} style={ui.productMeta}>{first?.name || 'Đơn hàng tại shop'}</Text><Text style={[ui.productMeta, { marginTop: 3 }]}>{orderDate(item.created_at)}</Text></View>
        </View>
        <View style={ui.between}><Text style={ui.caption}>{count(item.quantity || 0)}{t(' sản phẩm', ' items')}</Text><View style={[ui.row, { gap: 8 }]}><Text style={ui.orderAmount}>{money(item.total_vnd)}</Text><Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={IOS.secondary} /></View></View>
      </Pressable>
      {open ? <View style={ui.orderDetail}>
        {(item.items || []).map(line => <View key={line.id} style={{ gap: 4, marginBottom: 14 }}><Text style={ui.productName}>{line.name || 'Sản phẩm không còn trong danh mục'}</Text>{line.variant_title ? <Text style={ui.caption}>{line.variant_title}</Text> : null}<View style={ui.between}><Text style={[ui.caption, ui.grow]} selectable>{line.sku || '—'}</Text><Text style={ui.caption}>{line.quantity} × {money(line.price_vnd)}</Text></View></View>)}
        {!item.items?.length ? <Text style={[ui.caption, { marginBottom: 12 }]}>Chưa có chi tiết sản phẩm.</Text> : null}
        {item.shipping_fee !== null ? <View style={ui.detailLine}><Text style={ui.caption}>{t('Phí vận chuyển', 'Shipping')}</Text><Text style={ui.productName}>{money(item.shipping_fee)}</Text></View> : null}
        {Boolean(item.discount_amount) ? <View style={ui.detailLine}><Text style={ui.caption}>{t('Giảm giá', 'Discount')}</Text><Text style={ui.productName}>−{money(item.discount_amount!)}</Text></View> : null}
        {item.payment_method ? <View style={ui.detailLine}><Text style={ui.caption}>{t('Thanh toán', 'Payment')}</Text><Text style={ui.productName}>{item.payment_method === 'COD' ? t('Khi nhận hàng', 'Cash on delivery') : item.payment_method}</Text></View> : null}
        {item.payment_status ? <View style={ui.detailLine}><Text style={ui.caption}>{t('Trạng thái thanh toán', 'Payment status')}</Text><Text style={ui.productName}>{{ paid: t('Đã thanh toán', 'Paid'), unpaid: t('Chưa thanh toán', 'Unpaid'), initiated: t('Đang xử lý', 'Processing'), failed: t('Thất bại', 'Failed'), cancelled: t('Đã hủy', 'Cancelled') }[item.payment_status] || item.payment_status}</Text></View> : null}

      </View> : null}
      <View style={{ flexDirection: 'row', gap: 9, padding: 13, borderTopWidth: 1, borderColor: IOS.separator }}>
        <Pressable accessibilityRole="button" accessibilityLabel={'Theo dõi đơn #' + item.id} onPress={() => openDetail(item.id, 'tracking')} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8, paddingVertical: 10 }]}><Ionicons name="navigate-outline" size={17} color={BRAND.orangeInk} /><Text style={[ui.secondaryText, { fontSize: 13 }]}>{t('Theo dõi', 'Track')}</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={'Quản lý đơn #' + item.id} onPress={() => openDetail(item.id, 'edit')} style={[ui.primaryButton, { flex: 1.2, minHeight: 44, paddingHorizontal: 8, paddingVertical: 10, backgroundColor: BRAND.orangeInk }]}><Text style={[ui.primaryText, { fontSize: 13 }]}>{['delivered', 'cancelled', 'returned'].includes(item.status) ? t('Thông tin đơn', 'Order details') : t('Xử lý đơn', 'Manage order')}</Text></Pressable>
      </View>
    </View>;
  };
  return <View style={{ flex: 1, minHeight: 0 }}>
    <View style={[ui.search, { marginBottom: 8, flexShrink: 0 }]}><Ionicons name="search" size={19} color={IOS.secondary} /><TextInput accessibilityLabel={t('Tìm đơn hàng', 'Search orders')} style={ui.searchInput} value={query} onChangeText={setQuery} placeholder={t('Mã đơn hoặc tên người mua', 'Order ID or buyer')} placeholderTextColor={IOS.secondary} autoCorrect={false} maxLength={200} returnKeyType="search" onSubmitEditing={Keyboard.dismiss} />{query ? <Pressable accessibilityRole="button" accessibilityLabel="Xóa tìm kiếm đơn hàng" onPress={() => setQuery('')} style={{ minWidth: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="close-circle" size={19} color={IOS.secondary} /></Pressable> : null}</View>
    <View testID="order-filters" style={{ flexShrink: 0, minHeight: 62, paddingBottom: 10 }}><ScrollView ref={filters} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 22, paddingVertical: 4, gap: 8, alignItems: 'center' }} style={{ flexGrow: 0, flexShrink: 0 }}>
      {[{ key: 'all', label: t('Tất cả', 'All') }, ...states].map(state => <Pressable key={state.key} accessibilityRole="button" accessibilityLabel={state.label} accessibilityState={{ selected: status === state.key }} onLayout={e => { chipPositions.current[state.key] = e.nativeEvent.layout.x; }} onPress={() => chooseStatus(state.key)} style={[ui.orderChip, state.key === status && { backgroundColor: BRAND.orangeSoft, borderColor: BRAND.orange }]}><Text style={[ui.orderChipText, state.key === status && { color: BRAND.orangeInk }]}>{state.label}{statusCounts ? '  ' + count(state.key === 'all' ? Object.values(statusCounts).reduce((sum, value) => sum + value, 0) : statusCounts[state.key] || 0) : ''}</Text></Pressable>)}
    </ScrollView></View>
    <FlatList onScroll={event => { scrollPosition.current = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={64} ref={list} testID="orders-list" data={items} keyExtractor={item => String(item.id)} renderItem={renderOrder} extraData={expanded} style={{ flex: 1 }} contentContainerStyle={[ui.sheetScroll, { paddingBottom: embedded ? dockContentInset(insets.bottom) : 24 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" initialNumToRender={8} maxToRenderPerBatch={6} windowSize={7}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(0, true)} tintColor={BRAND.navy} />}
      ListHeaderComponent={<Text style={[ui.caption, { marginBottom: 12 }]}>{total === null ? t('Đang tải đơn hàng…', 'Loading orders…') : count(total) + t(' đơn hàng', ' orders')}</Text>}
      ListEmptyComponent={!loading && !error ? <View style={ui.center}><Ionicons name="receipt-outline" size={36} color={IOS.tertiary} /><Text style={ui.loadingText}>{t('Không tìm thấy đơn hàng', 'No orders found')}</Text></View> : undefined}
      ListFooterComponent={<>{error ? <View style={ui.errorCard}><Text style={ui.error}>{error}</Text><Pressable accessibilityRole="button" onPress={() => void load(failedOffset.current)} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Thử lại', 'Retry')}</Text></Pressable></View> : null}{loading && !items.length || loadingMore ? <ActivityIndicator color={BRAND.navy} style={{ margin: 24 }} /> : !error && total !== null && items.length < total ? <Pressable accessibilityRole="button" onPress={() => void load(items.length)} style={ui.secondaryButton}><Text style={ui.secondaryText}>Xem thêm đơn hàng</Text></Pressable> : null}</>}
    />
    <OrderFeedback message={feedback} bottom={embedded ? dockContentInset(insets.bottom) : 12} />
    <OrderEditor id={editingId} initialView={detailView} onClose={() => setEditingId(null)} onUpdated={updated => { setItems(previous => previous.flatMap(item => item.id !== updated.id ? [item] : status !== 'all' && updated.status !== status ? [] : [{ ...item, status: updated.status, customer_name: updated.shipping_name || item.customer_name, payment_status: updated.payment_status }])); loadedAt.current = 0; void load(0); onChanged?.(); showFeedback(t('Đơn #', 'Order #') + updated.id + ' · ' + (states.find(item => item.key === updated.status)?.label || 'Đã lưu')); }} />
  </View>;
}
