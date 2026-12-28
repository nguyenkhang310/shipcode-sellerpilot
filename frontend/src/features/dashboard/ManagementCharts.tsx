import { useRef, useState } from 'react';
import { Pressable, Text, View, ViewInstance } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { ManagementData } from '../../api/types';
import { axisFont, axisGutter } from '../../components/ui/axis';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';

type ChartProps = { data: ManagementData; days: number; pending: boolean; selectedDate?: string | null };
const HEIGHT = 178, TOP = 12, BASELINE = 144;

function niceCeiling(max: number) {
  if (max <= 1) return 1;
  const base = 10 ** Math.floor(Math.log10(max));
  return ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find(step => step * base >= max) ?? 10) * base;
}

export function SalesTrend({ data, days, pending, selectedDate }: ChartProps) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, money, shortMoney, shortDay } = useI18n();
  const [selection, setSelection] = useState<{ period: string; index: number } | null>(null);
  const [width, setWidth] = useState(0);
  const chart = useRef<ViewInstance>(null);
  const series = pending ? [] : data.series;
  const hourly = days === 1;
  const pointLabel = (date: string) => hourly ? date.slice(11, 16) : shortDay(date);
  const period = selectedDate || days + ':' + data.from_date;
  const selected = selection?.period === period ? selection.index : null;
  const index = selected === null ? null : Math.min(selected, series.length - 1);
  const ceiling = niceCeiling(Math.max(1, ...series.map(point => point.value)));
  const ticks = [0, .5, 1].map(part => ({ part, label: pending ? '—' : shortMoney(ceiling * part) }));
  const left = axisGutter(ticks.map(tick => tick.label));
  const right = Math.max(left + 1, width - 6);
  const step = (right - left) / Math.max(1, series.length - 1);
  // Straight segments: a smoothed curve would suggest values between observations.
  const points = series.map((point, i) => ({ x: left + i * step, y: BASELINE - point.value / ceiling * (BASELINE - TOP) }));
  const path = points.map((point, i) => `${i ? 'L' : 'M'}${point.x},${point.y}`).join(' ');
  const focus = index !== null && index >= 0 ? points[index] : null;
  const picked = index !== null && index >= 0 ? series[index] : null;
  const marks = series.length ? [...new Set([0, Math.floor((series.length - 1) / 2), series.length - 1])] : [];
  const empty = pending || !series.length;
  return <View>
    <View style={[ui.between, { minHeight: 24, marginBottom: 6 }]}>
      <Text style={[ui.caption, { fontSize: 13 }]}>{picked ? pointLabel(picked.date) : hourly ? t('Theo giờ') + ' · ' + (selectedDate ? shortDay(selectedDate) : t('Hôm nay')) : t('Theo ngày') + ' · ' + t('{days} ngày', { days })}</Text>
      <Text style={[ui.caption, { fontSize: 13 }, picked && { fontWeight: '600', color: IOS.label }]}>{picked ? money(picked.value) : pending ? '—' : 'VND'}</Text>
    </View>
    <Pressable disabled={empty} ref={chart} testID="sales-chart" accessibilityRole="adjustable" accessibilityState={{ disabled: empty }} accessibilityLabel={t('Biểu đồ giá trị đơn hàng')}
      aria-valuemin={0} aria-valuemax={Math.max(0, series.length - 1)} aria-valuenow={index ?? 0}
      aria-valuetext={pending ? t('Chưa có số liệu kỳ này') : picked ? pointLabel(picked.date) + ': ' + money(picked.value) : t('Chọn mốc để xem giá trị đơn hàng')}
      accessibilityActions={[{ name: 'increment', label: t('Mốc tiếp theo') }, { name: 'decrement', label: t('Mốc trước') }]}
      onAccessibilityAction={event => {
        if (empty) return;
        setSelection({ period, index: Math.max(0, Math.min(series.length - 1, (selected ?? 0) + (event.nativeEvent.actionName === 'increment' ? 1 : -1))) });
      }}
      onLayout={event => setWidth(Math.floor(event.nativeEvent.layout.width))}
      onPress={event => {
        const pageX = event.nativeEvent.pageX;
        // SVG children report different local origins. Measure the whole plot
        // so taps resolve to the same time slot on iOS and web.
        chart.current?.measureInWindow((origin, _top, measured) => {
          if (!measured || !Number.isFinite(pageX)) return;
          setSelection({ period, index: Math.max(0, Math.min(series.length - 1, Math.round((pageX - origin - left) / step))) });
        });
      }} style={{ height: HEIGHT }}>
      {width > 0 ? <Svg width={width} height={HEIGHT}>
        <Defs><LinearGradient id="sales-shade" x1={0} y1={0} x2={0} y2={1}><Stop offset={0} stopColor={BRAND.orange} stopOpacity={0.2} /><Stop offset={1} stopColor={BRAND.orange} stopOpacity={0} /></LinearGradient></Defs>
        {ticks.map(({ part, label }) => {
          const y = BASELINE - part * (BASELINE - TOP);
          return [<Line key={'line' + part} x1={left} x2={right} y1={y} y2={y} stroke={IOS.separator} />,
            <SvgText key={'label' + part} x={left - 8} y={y + 4} textAnchor="end" fontSize={11} fontFamily={axisFont} fill={IOS.secondary}>{label}</SvgText>];
        })}
        {points.length > 1 ? <><Path d={path + ` L${right},${BASELINE} L${left},${BASELINE} Z`} fill="url(#sales-shade)" /><Path d={path} stroke={BRAND.orange} strokeWidth={2.25} fill="none" strokeLinecap="round" strokeLinejoin="round" /></>
          : points.length ? <Circle cx={left} cy={points[0]!.y} r={4} fill={BRAND.orange} /> : null}
        {focus ? <><Line x1={focus.x} x2={focus.x} y1={TOP} y2={BASELINE} stroke={IOS.tertiary} strokeDasharray="3 4" /><Circle cx={focus.x} cy={focus.y} r={5} fill={BRAND.orangeInk} stroke={IOS.card} strokeWidth={2} /></> : null}
        {marks.map(i => <SvgText key={i} x={points[i]!.x} y={BASELINE + 22} fontSize={12} fontFamily={axisFont} fill={IOS.secondary} textAnchor={i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'}>{pointLabel(series[i]!.date)}</SvgText>)}
      </Svg> : null}
    </Pressable>
  </View>;
}

export function OrderDistribution({ data, days, pending, selectedDate }: ChartProps) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, count, shortDay } = useI18n();
  const counts = pending ? {} : data.order_status_counts || {};
  const groups = [
    { label: 'Chờ xử lý', value: (counts.pending || 0) + (counts.paid || 0), color: BRAND.orange },
    { label: 'Đang giao', value: counts.shipped || 0, color: '#6E9FD6' },
    { label: 'Đã giao', value: counts.delivered || 0, color: '#4FAE86' },
    { label: 'Hủy / Hoàn', value: (counts.cancelled || 0) + (counts.returned || 0), color: IOS.tertiary },
  ] as const;
  const total = groups.reduce((sum, group) => sum + group.value, 0);
  return <View testID="order-distribution" style={ui.card}>
    <View style={ui.between} accessible accessibilityLabel={pending ? t('Chưa có số liệu kỳ này') : t('{count} đơn trong kỳ', { count: count(total) })}>
      <Text style={[ui.metricValue, { fontSize: 28, lineHeight: 34 }]}>{pending ? '—' : count(total)}<Text style={[ui.caption, { fontWeight: '400', letterSpacing: 0 }]}>  {t('đơn trong kỳ')}</Text></Text>
      <Text style={ui.caption}>{selectedDate ? shortDay(selectedDate) : days === 1 ? t('Hôm nay') : t('{days} ngày', { days })}</Text>
    </View>
    <View style={{ flexDirection: 'row', gap: 3, height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: IOS.fill, marginTop: 14, marginBottom: 8 }}>
      {!pending && total > 0 ? groups.filter(group => group.value > 0).map(group => <View key={group.label} style={{ flex: group.value, backgroundColor: group.color }} />) : null}
    </View>
    {groups.map((group, index) => <View key={group.label} style={[ui.row, { gap: 10, minHeight: 42, borderTopWidth: index ? 1 : 0, borderColor: IOS.separator }]}>
      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: group.color }} />
      <Text style={[ui.caption, ui.grow, { fontSize: 15, color: IOS.label }]}>{t(group.label)}</Text>
      <Text style={[ui.caption, { fontVariant: ['tabular-nums'] }]}>{!pending && total > 0 ? Math.round(group.value / total * 100) + '%' : ''}</Text>
      <Text style={{ minWidth: 34, textAlign: 'right', fontSize: 16, lineHeight: 22, fontWeight: '600', color: IOS.label, fontVariant: ['tabular-nums'] }}>{pending ? '—' : count(group.value)}</Text>
    </View>)}
  </View>;
}
