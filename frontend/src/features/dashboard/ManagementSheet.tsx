import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { API_URL, ApiError } from '../../api/client';
import { getProducts } from '../../api/sellerPilot';
import { ManagementData, ShopNotification, StoreProduct } from '../../api/types';
import { KeyboardFrame } from '../../components/layout/KeyboardFrame';
import { useBottomInset, useNarrowLayout, useWideLayout } from '../../components/layout/useLayout';
import { ProductThumbnail } from '../../components/ui/ProductThumbnail';
import { SectionHead } from '../../components/ui/SectionHead';
import { Tap } from '../../components/ui/Tap';
import type { AskQuestion } from '../assistant/question';
import { useI18n } from '../../i18n/LanguageProvider';
import { LanguageSettings } from '../../i18n/LanguageSettings';
import { useTheme } from '../../theme/ThemeProvider';
import { LiveVoiceSettings } from '../assistant/live/preferences';
import { SecuritySettings } from '../auth/SecuritySettings';
import { openNotification } from '../notifications/content';
import { NotificationList } from '../notifications/NotificationList';
import { NotificationSettings } from '../notifications/NotificationSettings';
import type { ManagementRoute } from './DashboardScreen';
import { OrdersPanel } from './OrdersPanel';
import { ProductEditor } from './ProductEditor';

const PRODUCT_STATES = { active: 'Đang bán', draft: 'Bản nháp', archived: 'Đã ẩn' } as const;
const TITLES = { products: 'Sản phẩm', orders: 'Đơn hàng', inventory: 'Hàng sắp hết', tasks: 'Việc cần xử lý', settings: 'Shop' } as const;
const STORE_LINKS = [
  ['storefront-outline', 'Kênh người bán', '/seller'],
  ['chatbubble-ellipses-outline', 'Tin nhắn khách hàng', '/seller/inbox'],
  ['star-outline', 'Đánh giá', '/seller/reviews'],
  ['ticket-outline', 'Mã giảm giá', '/seller/marketing'],
] as const;

export function ManagementSheet({ route, onClose, onOpen, data, onAsk, onStore, darkMode, onDarkMode, onRefresh, embedded = false, active = true, connectionError = '', refreshing = false, revision = 0, tasks: counters = data?.tasks, notifications }: {
  route: ManagementRoute | null; onClose: () => void; onOpen: (route: ManagementRoute) => void;
  data: ManagementData | null; onAsk: AskQuestion; onStore: (path: string) => void;
  darkMode: boolean; onDarkMode: (dark: boolean) => void; onRefresh: () => void;
  embedded?: boolean; active?: boolean; connectionError?: string; refreshing?: boolean; revision?: number;
  tasks?: ManagementData['tasks']; notifications?: ShopNotification[];
}) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, count, money, time } = useI18n();
  const insets = useSafeAreaInsets();
  const desktop = useWideLayout(), narrow = useNarrowLayout(), bottomInset = useBottomInset();
  const wide = desktop && embedded, dialog = desktop && !embedded;
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [items, setItems] = useState<StoreProduct[]>([]);
  const [total, setTotal] = useState(0), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const [retry, setRetry] = useState(0), [connectionOpen, setConnectionOpen] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const lastLoaded = useRef<{ key: string; at: number } | null>(null);
  const loadKey = `${route?.kind}:${query}:${retry}:${revision}`;
  const load = async (offset: number) => {
    if (!route || !['products', 'inventory'].includes(route.kind)) return;
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    setLoading(true); setError('');
    try {
      const result = await getProducts(query, route.kind === 'inventory', offset, request.signal);
      if (request.signal.aborted) return;
      setItems(previous => offset ? [...previous, ...result.data.items.filter(item => !previous.some(old => old.id === item.id))] : result.data.items);
      setTotal(result.data.total);
      lastLoaded.current = { key: loadKey, at: Date.now() };
    } catch (e) { if (!request.signal.aborted) { lastLoaded.current = null; setError(e instanceof ApiError ? e.message : t('Chưa kết nối được shop. Vui lòng thử lại.')); } }
    finally { if (!request.signal.aborted) setLoading(false); }
  };
  useEffect(() => { setQuery(''); setItems([]); setTotal(0); setError(''); lastLoaded.current = null; }, [route]);
  useEffect(() => { if (route && ['products', 'inventory'].includes(route.kind)) { setItems([]); setTotal(0); setError(''); setLoading(true); } }, [query, route?.kind]);
  useEffect(() => {
    if (!route || !active) { controller.current?.abort(); return; }
    // Re-entering a warm tab keeps its loaded pages and scroll position. A shop
    // write, edit, search or explicit retry changes the key and always reloads.
    if (embedded && lastLoaded.current?.key === loadKey && Date.now() - lastLoaded.current.at < 30_000) {
      setLoading(false); return;
    }
    const timer = setTimeout(() => { void load(0); }, query ? 250 : 0);
    return () => { clearTimeout(timer); controller.current?.abort(); };
  }, [route, query, retry, revision, active, embedded, loadKey]);
  const isList = route && ['products', 'inventory'].includes(route.kind);
  const chevron = <Ionicons name="chevron-forward" size={16} color={IOS.tertiary} />;
  const productCard = (item: StoreProduct) => {
    const low = item.stock <= 5, selling = item.status === 'active';
    return <View key={item.id} testID={'product-card-' + item.id} style={[ui.listCard, wide && s.column]}>
      <View style={[ui.row, { gap: 14, alignItems: 'flex-start' }]}><ProductThumbnail uri={item.image_url} size={76} radius={18} label={t('Ảnh {name}', { name: item.name })} />
        <View style={[ui.grow, { gap: 3 }]}><Text numberOfLines={2} style={ui.productName}>{item.name}</Text><Text style={ui.productPrice}>{money(item.price_vnd)}</Text>
          <Text selectable numberOfLines={1} style={[ui.caption, { fontSize: 13 }]}>SKU {item.sku}</Text></View></View>
      <View style={[ui.between, { flexWrap: 'wrap', gap: 8 }]}>
        <Text style={[ui.caption, { flexShrink: 1 }, low && { color: IOS.amber, fontWeight: '600' }]}>{t(low ? 'Kho thấp · {stock}' : 'Kho {stock}', { stock: count(item.stock) })}<Text style={[ui.caption, { fontWeight: '400' }]}> · {t('{count} đã bán', { count: count(item.sold_count) })}</Text></Text>
        <View style={[ui.pill, selling && { backgroundColor: IOS.greenSoft }]}><Text style={[ui.pillText, selling && { color: IOS.green }]}>{item.status in PRODUCT_STATES ? t(PRODUCT_STATES[item.status as keyof typeof PRODUCT_STATES]) : item.status}</Text></View>
      </View>
      <View style={[ui.row, { gap: 10 }]}>
        <Tap accessibilityRole="button" accessibilityLabel={t('Soạn bản chỉnh sửa cho {name}', { name: item.name })} onPress={() => { onClose(); onAsk('Tối ưu tiêu đề và mô tả SKU {sku} cho rõ ràng hơn. Giữ nguyên thông số, không thêm tính năng chưa có.', { sku: item.sku }); }} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: narrow ? 4 : 8 }]}><Text style={[ui.secondaryText, narrow && { fontSize: 14 }]}>{t('Gợi ý nội dung')}</Text></Tap>
        <Tap accessibilityRole="button" accessibilityLabel={t('Chỉnh sửa thủ công {name}', { name: item.name })} onPress={() => setEditingId(item.id)} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8, backgroundColor: BRAND.orangeSoft }]}><Text style={[ui.secondaryText, { color: BRAND.orangeInk }, narrow && { fontSize: 14 }]}>{t('Chỉnh sửa')}</Text></Tap>
      </View>
    </View>;
  };
  const tasks = [
    ['time-outline', 'Đơn chờ xác nhận', counters?.pending_orders, () => onOpen({ kind: 'orders', status: 'pending' })],
    ['cube-outline', 'Đơn chờ lấy hàng', counters?.packing_orders, () => onOpen({ kind: 'orders', status: 'paid' })],
    ['car-outline', 'Đơn đang giao', counters?.shipping_orders, () => onOpen({ kind: 'orders', status: 'shipped' })],
    ['archive-outline', 'Sản phẩm sắp hết', counters?.low_stock_products, () => onOpen({ kind: 'inventory' })],
    ['star-outline', 'Đánh giá chưa phản hồi', counters?.unanswered_reviews, () => onStore('/seller/reviews?unanswered=1')],
  ] as const;
  const connected = Boolean(data) && !connectionError;

  // One column on phones; on a desktop the display settings sit beside the shop's own.
  const displaySettings = <>
    <SectionHead title={t('Giao diện và ngôn ngữ')} style={wide && { marginTop: 0 }} />
    <View style={ui.listCard}>
      <LanguageSettings />
      <View style={[ui.between, s.switchRow, { borderColor: IOS.separator }]}><Text style={ui.productName}>{t('Giao diện tối')}</Text><Switch accessibilityLabel={t('Giao diện tối')} value={darkMode} onValueChange={onDarkMode} trackColor={{ true: BRAND.orange, false: IOS.fill }} /></View>
    </View>
    <NotificationSettings />
    <LiveVoiceSettings />
  </>;
  const storeSettings = <>
    <SectionHead title={t('Quản lý gian hàng')} />
    <View style={ui.grouped}>{STORE_LINKS.map(([icon, label, path], index) => <View key={path}>{index ? <View style={ui.separator} /> : null}<Tap accessibilityRole="button" accessibilityLabel={t(label)} onPress={() => onStore(path)} style={ui.menuRow}><Ionicons name={icon} size={22} color={IOS.secondary} /><Text style={ui.menuText}>{t(label)}</Text>{chevron}</Tap></View>)}</View>
    <SectionHead title={t('Tài khoản & bảo mật')} />
    <SecuritySettings />
    <Tap accessibilityRole="button" accessibilityLabel={t('Thông tin kết nối')} accessibilityState={{ expanded: connectionOpen }} onPress={() => setConnectionOpen(value => !value)} style={[ui.between, { minHeight: 48, paddingHorizontal: 6 }]}><Text style={ui.caption}>{t('Thông tin kết nối')}</Text><Ionicons name={connectionOpen ? 'chevron-up' : 'chevron-down'} size={16} color={IOS.secondary} /></Tap>
    {connectionOpen ? <Text selectable style={[ui.caption, { paddingHorizontal: 6 }]}>{API_URL}</Text> : null}
  </>;

  const content = <View accessibilityViewIsModal={!embedded} style={embedded ? { flex: 1 } : [ui.sheet, { paddingBottom: Math.max(insets.bottom, 16) }, dialog && ui.dialog]}>
    {!embedded && route ? <>{dialog ? null : <View style={ui.sheetHandle} />}<View style={ui.sheetHeader}><Text accessibilityRole="header" style={[ui.sheetTitle, ui.grow]}>{t(TITLES[route.kind])}</Text>
      <Tap accessibilityRole="button" accessibilityLabel={t('Đóng')} onPress={onClose} style={ui.sheetClose}><Ionicons name="close" size={21} color={IOS.label} /></Tap></View></> : null}
    {isList ? <View style={wide && s.wide}><View style={[ui.search, wide && { marginHorizontal: 0 }]}><Ionicons name="search" size={19} color={IOS.secondary} /><TextInput accessibilityLabel={t('Tìm sản phẩm')} style={ui.searchInput} value={query} onChangeText={setQuery} placeholder={t('Tên sản phẩm hoặc SKU')} placeholderTextColor={IOS.secondary} autoCorrect={false} maxLength={200} returnKeyType="search" />
      {query ? <Tap accessibilityRole="button" accessibilityLabel={t('Xóa tìm kiếm sản phẩm')} onPress={() => setQuery('')} style={ui.circleButton}><Ionicons name="close-circle" size={20} color={IOS.tertiary} /></Tap> : null}</View></View> : null}
    {route?.kind === 'orders' ? <OrdersPanel revision={revision} initialStatus={route.status} embedded={embedded} active={active} onStore={onStore} onChanged={onRefresh} /> : <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={[ui.sheetScroll, embedded && { paddingTop: isList ? 0 : 6, paddingBottom: bottomInset }, wide && s.wide]} showsVerticalScrollIndicator={false}>
      {error ? <View style={ui.errorCard}><Text style={ui.error}>{tr(error)}</Text><Tap accessibilityRole="button" style={ui.secondaryButton} onPress={() => setRetry(value => value + 1)}><Text style={ui.secondaryText}>{t('Thử lại')}</Text></Tap></View> : null}
      {isList ? <><Text style={[ui.caption, { marginBottom: 10, marginLeft: 6 }]}>{loading && !items.length ? t('Đang tải dữ liệu…') : t('{count} sản phẩm', { count: count(total) })}</Text>
        <View style={wide && s.grid}>{items.map(productCard)}</View>
        {loading ? <ActivityIndicator color={BRAND.orangeInk} style={{ margin: 20 }} /> : !items.length && !error ? <View style={ui.center}><Ionicons name="cube-outline" size={36} color={IOS.tertiary} /><Text style={ui.loadingText}>{t('Không tìm thấy kết quả')}</Text></View> : null}
        {!loading && items.length < total ? <Tap accessibilityRole="button" onPress={() => void load(items.length)} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Xem thêm')}</Text></Tap> : null}
      </> : null}
      {route?.kind === 'tasks' ? <View style={ui.grouped}>{tasks.map(([icon, label, value, action], index) => <View key={label}>{index ? <View style={ui.separator} /> : null}
        <Tap accessibilityRole="button" onPress={action} style={[ui.menuRow, { minHeight: 62 }]}><Ionicons name={icon} size={22} color={value ? BRAND.orangeInk : IOS.secondary} /><Text style={ui.menuText}>{t(label)}</Text><Text style={[ui.orderAmount, !value && { color: IOS.secondary, fontWeight: '400' }]}>{value === undefined ? '—' : count(value)}</Text>{chevron}</Tap></View>)}</View> : null}
      {route?.kind === 'tasks' && notifications ? <NotificationList items={notifications} onOpen={kind => openNotification(kind, onOpen, onStore)} /> : null}
      {route?.kind === 'settings' ? <View style={wide && s.columns}>
        <View style={wide && s.half}>
          <View style={ui.listCard}>
            <View style={ui.row}><View style={[ui.iconTile, { width: 48, height: 48, borderRadius: 16, backgroundColor: BRAND.orangeSoft }]}><Ionicons name="storefront-outline" size={23} color={BRAND.orangeInk} /></View>
              <View style={ui.grow}><Text style={ui.listTitle}>{data?.shop.name || t('Chưa kết nối shop')}</Text>
                <View style={[ui.row, { gap: 7 }]}><View style={[ui.dot, !connected && { backgroundColor: connectionError ? IOS.red : IOS.tertiary }]} /><Text style={[ui.caption, { flexShrink: 1 }]}>{connectionError ? t('Chưa đồng bộ được dữ liệu mới') : refreshing ? t('Đang đồng bộ…') : data ? t('Đã kết nối shop nội bộ') : t('Chưa kết nối')}</Text></View></View></View>
            {data ? <Text style={ui.caption}>{[data.shop.location, t('Cập nhật {time}', { time: time(data.updated_at) })].filter(Boolean).join(' · ')}</Text> : null}
            {connectionError ? <Text accessibilityRole="alert" style={ui.error}>{tr(connectionError)}</Text> : null}
            <View style={[ui.row, { gap: 10 }]}>
              <Tap accessibilityRole="button" accessibilityLabel={t('Đồng bộ dữ liệu')} disabled={refreshing} onPress={onRefresh} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8 }]}>{refreshing ? <ActivityIndicator color={IOS.label} /> : <Text style={ui.secondaryText}>{t('Đồng bộ')}</Text>}</Tap>
              <Tap accessibilityRole="button" onPress={() => onStore('/shop/' + (data?.shop.slug || 'utech-official'))} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8 }]}><Text style={ui.secondaryText}>{t('Mở gian hàng')}</Text></Tap>
            </View>
          </View>
          {wide ? storeSettings : null}
        </View>
        <View style={wide && s.half}>{displaySettings}</View>
        {wide ? null : storeSettings}
      </View> : null}
    </ScrollView>}
    <ProductEditor id={editingId} onClose={() => setEditingId(null)} onUpdated={() => { setRetry(value => value + 1); onRefresh(); }} />
  </View>;
  return embedded ? content : <Modal visible={Boolean(route)} transparent animationType={dialog ? 'fade' : 'slide'} onRequestClose={onClose}><KeyboardFrame style={[ui.modalOverlay, dialog && ui.dialogOverlay]}><Pressable accessibilityRole="button" accessibilityLabel={t('Đóng bảng quản lý')} style={StyleSheet.absoluteFill} onPress={onClose} />{content}</KeyboardFrame></Modal>;
}

const s = StyleSheet.create({
  wide: { width: '100%', maxWidth: 1180, alignSelf: 'center', paddingHorizontal: 32 },
  columns: { flexDirection: 'row', gap: 24, alignItems: 'flex-start' },
  half: { flex: 1, minWidth: 0 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  column: { flexGrow: 1, flexBasis: 340, maxWidth: 548, marginBottom: 0 },
  switchRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14 },
});
