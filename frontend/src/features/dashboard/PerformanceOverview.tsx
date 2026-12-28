import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { ManagementData } from '../../api/types';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import type { ManagementRoute } from './DashboardScreen';
import { matchesPeriod } from './dates';
import { SalesTrend } from './ManagementCharts';
import { MetricValue, OrderValue } from './OrderValue';

type Props = {
  data: ManagementData; days: number; selectedDate: string | null; loading: boolean; refreshing: boolean; error: string;
  onOpen: (route: ManagementRoute) => void;
};

/** Period-bound values stay inside one stable layout, including pending/error states. */
export function PerformanceOverview({ data, days, selectedDate, loading, refreshing, error, onOpen }: Props) {
  const { IOS, BRAND, ui } = useTheme();
  const { t, tr, count, money, decimal } = useI18n();
  const ready = matchesPeriod(data, days, selectedDate);
  const change = ready ? data.change_percent : null;
  const down = change !== null && change < 0;
  const shown = (value: number | undefined, currency = false) => ready && value !== undefined ? currency ? money(value) : count(value) : '—';
  const metrics = [
    { label: 'Đơn hợp lệ', value: shown(data.order_count), testID: 'dashboard-order-count', status: undefined },
    { label: 'Trung bình / đơn', value: shown(data.average_order_vnd, true), testID: 'dashboard-average-order', status: undefined },
    { label: 'Giá trị đã giao', value: shown(data.delivered_value_vnd, true), testID: 'dashboard-delivered-value', status: 'delivered' },
    { label: 'Đơn đã hủy', value: shown(data.order_status_counts?.cancelled), testID: undefined, status: 'cancelled' },
  ] as const;
  const period = selectedDate || t('{days} ngày', { days });
  return <View testID="period-summary" accessibilityLabel={ready ? t('Số liệu {period}', { period }) : loading ? t('Đang tải số liệu {period}', { period }) : t('Chưa có số liệu {period}', { period })}>
    <View style={[ui.card, { borderRadius: 28, paddingTop: 20, paddingBottom: 12 }]}>
      <Text style={ui.caption}>{t('Giá trị đơn hàng')}</Text>
      <OrderValue value={shown(data.order_value_vnd)} colour={IOS.label} muted={IOS.secondary} />
      <View style={s.comparison}>
        {change !== null ? <View style={[ui.orderStatus, { backgroundColor: down ? IOS.redSoft : IOS.greenSoft }]}>
          <Ionicons name={down ? 'arrow-down' : 'arrow-up'} size={13} color={down ? IOS.red : IOS.green} />
          <Text style={[s.delta, { color: down ? IOS.red : IOS.green }]}>{change > 0 ? '+' : ''}{decimal(change)}%</Text>
        </View> : null}
        <Text numberOfLines={2} style={[ui.caption, { fontSize: 13, lineHeight: 18, flex: 1 }]}>{ready ? change !== null ? t('So với cùng thời lượng kỳ trước') : t('Chưa có dữ liệu kỳ trước để so sánh') : t('Đang chờ số liệu kỳ này')}</Text>
      </View>
      <SalesTrend data={data} days={days} selectedDate={selectedDate} pending={!ready} />
    </View>
    <View style={[ui.grouped, s.metrics]}>{metrics.map((metric, index) => <Tap key={metric.label} accessibilityRole="button" accessibilityLabel={t(metric.label) + ': ' + metric.value}
      onPress={() => onOpen({ kind: 'orders', status: metric.status })}
      style={[s.metric, { borderColor: IOS.separator }, index % 2 === 1 && { borderLeftWidth: StyleSheet.hairlineWidth }, index > 1 && { borderTopWidth: StyleSheet.hairlineWidth }]}>
      <Text numberOfLines={1} style={[ui.caption, { fontSize: 13, lineHeight: 18 }]}>{t(metric.label)}</Text>
      <MetricValue testID={metric.testID} value={metric.value} colour={IOS.label} />
    </Tap>)}</View>
    <View style={s.status}>
      {loading && !refreshing ? <ActivityIndicator testID="period-loading" size="small" color={BRAND.orangeInk} /> : error ? <Ionicons name="alert-circle-outline" size={15} color={IOS.red} /> : null}
      <Text accessibilityLiveRegion="polite" numberOfLines={2} style={[ui.caption, { fontSize: 13, lineHeight: 18, flex: 1 }, error ? { color: IOS.red } : null]}>{error ? tr(error) : loading ? t('Đang lấy số liệu kỳ này…') : t('Đơn hợp lệ không gồm đơn hủy / hoàn.')}</Text>
    </View>
  </View>;
}

const s = StyleSheet.create({
  comparison: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32, marginBottom: 8 },
  delta: { fontSize: 13, lineHeight: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 },
  metric: { width: '50%', minWidth: 0, paddingHorizontal: 18, paddingTop: 15, paddingBottom: 9 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 34, paddingHorizontal: 6, paddingTop: 8 },
});
