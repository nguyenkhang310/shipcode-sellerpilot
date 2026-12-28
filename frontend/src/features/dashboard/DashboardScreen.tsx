import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Image, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ManagementData } from '../../api/types';
import { ASSISTANT_LOGO } from '../../components/layout/navItems';
import { useBottomInset, useWideLayout } from '../../components/layout/useLayout';
import { ProductThumbnail } from '../../components/ui/ProductThumbnail';
import { SectionHead } from '../../components/ui/SectionHead';
import { Tap } from '../../components/ui/Tap';
import type { AskQuestion } from '../assistant/question';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { ActionQueue } from './ActionQueue';
import { matchesPeriod } from './dates';
import { OrderDistribution } from './ManagementCharts';
import { PerformanceOverview } from './PerformanceOverview';
import { PeriodPicker } from './PeriodPicker';

export type ManagementRoute = { kind: 'products' | 'orders' | 'inventory' | 'tasks' | 'settings'; status?: string };
type Props = {
  data: ManagementData | null; loading: boolean; refreshing: boolean; error: string; days: number;
  selectedDate: string | null; onDate: (date: string) => void; reduceMotion: boolean;
  onDays: (days: number) => void; onRefresh: () => void; onPullRefresh: () => void;
  onOpen: (route: ManagementRoute) => void; onAsk: AskQuestion;
  onStore: (path: string) => void;
};

export function DashboardScreen({ data, loading, refreshing, error, days, selectedDate, onDate, reduceMotion, onDays, onRefresh, onPullRefresh, onOpen, onAsk, onStore }: Props) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, count, decimal, time, today } = useI18n();
  const wide = useWideLayout(), bottomInset = useBottomInset();
  const ready = matchesPeriod(data, days, selectedDate);
  const askForPlan = () => selectedDate && ready && data
    ? onAsk('Phân tích số liệu tôi đang xem ngày {date}: giá trị đơn hợp lệ {value} đồng, {orders} đơn, giá trị đơn đã giao {delivered} đồng, {cancelled} đơn hủy/hoàn. Đây là số liệu của ngày đã chọn, không thay bằng số hôm nay. Đề xuất kế hoạch 7 ngày tới và cách đo kết quả; không coi giá trị đơn là lợi nhuận.',
      { date: selectedDate, value: data.order_value_vnd, orders: data.order_count, delivered: data.delivered_value_vnd, cancelled: data.cancelled_count })
    : onAsk('Phân tích số liệu {days} ngày qua và lập kế hoạch kinh doanh 7 ngày tới. Chọn sản phẩm ưu tiên, lịch làm và cách đo kết quả.', { days });
  const status = error ? t('Chưa đồng bộ') : data ? t('Cập nhật {time}', { time: time(data.updated_at) }) : t('Đang kết nối');

  const products = data ? <View>
    <SectionHead title={t('Sản phẩm nổi bật')} action={t('Danh mục')} onPress={() => onOpen({ kind: 'products' })} />
    <View style={ui.grouped}>
      {data.top_products.slice(0, 3).map((product, index) => <View key={product.id}>
        {index ? <View style={[ui.separator, { marginLeft: 84 }]} /> : null}
        <Tap accessibilityRole="button" onPress={() => onStore('/product/' + product.id)} style={s.product}>
          <ProductThumbnail uri={product.image_url} size={52} radius={14} label={t('Ảnh {name}', { name: product.name })} />
          <View style={ui.grow}><Text numberOfLines={2} style={ui.productName}>{product.name}</Text><Text style={[ui.caption, { marginTop: 2 }]}>{t('{count} đã bán · Lũy kế', { count: count(product.sold_count) })}</Text></View>
          <Ionicons name="chevron-forward" size={16} color={IOS.tertiary} />
        </Tap>
      </View>)}
      <View style={[ui.between, { paddingHorizontal: 18, minHeight: 50 }, data.top_products.length > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: IOS.separator }]}>
        <Text style={ui.caption}>{t('{count} đang bán', { count: count(data.active_products) })}</Text>
        <Text style={ui.caption}>{data.shop.rating > 0 ? <><Text style={{ color: IOS.amber }}>★ </Text>{decimal(data.shop.rating)} / 5</> : t('Chưa có đánh giá')}</Text>
      </View>
    </View>
  </View> : null;
  const advisor = <Tap accessibilityRole="button" accessibilityLabel={t('Phân tích & lập kế hoạch')} disabled={!ready || loading || Boolean(error)} onPress={askForPlan}
    style={[ui.card, s.advisor, { opacity: !ready || loading || error ? .5 : 1 }]}>
    <Image source={ASSISTANT_LOGO} resizeMode="contain" style={{ width: 46, height: 46, borderRadius: 23 }} />
    <View style={ui.grow}><Text style={ui.listTitle}>{t('Phân tích & lập kế hoạch')}</Text><Text style={ui.caption}>{t('SellerPilot đọc số liệu kỳ này và gợi ý việc nên làm.')}</Text></View>
    <Ionicons name="arrow-forward" size={19} color={BRAND.orangeInk} />
  </Tap>;

  const sync = <Tap accessibilityRole="button" accessibilityLabel={t('Đồng bộ số liệu')} accessibilityState={{ disabled: loading, busy: loading }} onPress={onRefresh} disabled={loading} style={ui.link}>
    <Text accessibilityLiveRegion="polite" style={[ui.caption, error ? { color: IOS.red } : null]}>{status}</Text>
    <View style={{ width: 26, alignItems: 'flex-end' }}><Ionicons name="refresh-outline" size={18} color={error ? IOS.red : BRAND.orangeInk} /></View>
  </Tap>;
  return <ScrollView testID="management-scroll" showsVerticalScrollIndicator={false}
    contentContainerStyle={[ui.scroll, { paddingTop: 6, paddingBottom: bottomInset }, wide && s.wide]}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onPullRefresh} tintColor={BRAND.orangeInk} />}>
    {wide ? null : <View style={[ui.between, { marginBottom: 14, alignItems: 'flex-end' }]}>
      <View style={ui.grow}><Text accessibilityRole="header" style={ui.title}>{t('Quản lý')}</Text>
        <Text style={ui.caption}>{today()}</Text></View>
      {sync}
    </View>}
    {error && !data ? <View style={ui.errorCard}><Text style={ui.error}>{tr(error)}</Text><Tap accessibilityRole="button" onPress={onRefresh} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Thử kết nối lại')}</Text></Tap></View> : null}
    <View style={wide && [ui.between, { alignItems: 'flex-start' }]}>
      <View style={wide && { width: 520 }}><PeriodPicker days={days} date={selectedDate} onDays={onDays} onDate={onDate} reduceMotion={reduceMotion} /></View>
      {wide ? sync : null}
    </View>
    {data ? <View style={wide && s.columns}>
      <View style={wide && { flex: 1.45, minWidth: 0 }}>
        <PerformanceOverview data={data} days={days} selectedDate={selectedDate} loading={loading} refreshing={refreshing} error={error} onOpen={onOpen} />
        {wide ? <>{products}{advisor}</> : null}
      </View>
      <View style={wide && { flex: 1, minWidth: 0 }}>
        <SectionHead title={t('Việc cần làm')} action={t('Xem tất cả')} onPress={() => onOpen({ kind: 'tasks' })} style={wide && { marginTop: 0 }} />
        <ActionQueue data={data} stale={Boolean(error)} reduceMotion={reduceMotion} onOpen={onOpen} onStore={onStore} onRefresh={onRefresh} />
        <SectionHead title={t('Trạng thái đơn')} />
        <OrderDistribution data={data} days={days} selectedDate={selectedDate} pending={!ready} />
      </View>
      {wide ? null : <>{products}{advisor}</>}
    </View> : <View style={[ui.card, { minHeight: 260, justifyContent: 'center', alignItems: 'center', gap: 12 }]}>
      {loading ? <ActivityIndicator color={BRAND.orangeInk} /> : <Ionicons name="storefront-outline" size={30} color={IOS.tertiary} />}
      <Text style={ui.caption}>{loading ? t('Đang lấy số liệu từ shop…') : t('Kết nối shop để xem số liệu')}</Text>
    </View>}
  </ScrollView>;
}

const s = StyleSheet.create({
  wide: { width: '100%', maxWidth: 1180, alignSelf: 'center', paddingHorizontal: 32 },
  columns: { flexDirection: 'row', gap: 24, alignItems: 'flex-start' },
  product: { minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13, paddingHorizontal: 18 },
  advisor: { marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
});
