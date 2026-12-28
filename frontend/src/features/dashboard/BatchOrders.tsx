import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../../api/client';
import { createMessageId } from '../../api/chatRequests';
import { getManagement, updateOrder } from '../../api/sellerPilot';
import type { PlannedOrder } from '../../api/types';
import { useFormScroll } from '../../components/layout/useFormScroll';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { EditorSheet } from './EditorSheet';

/** A row keeps its version and request ID for as long as the sheet is open, so a retry can never confirm an order twice. */
type Row = PlannedOrder & { request: string; chosen: boolean; result?: 'done' | 'failed' | 'changed' };

export function BatchOrders({ reduceMotion, onClose, onChanged }: { reduceMotion: boolean; onClose: () => void; onChanged: () => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, count, money, dateTime } = useI18n();
  const form = useFormScroll();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const mounted = useRef(true), running = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The list is read once and then frozen: new orders never join an approval the seller is looking at.
  useEffect(() => {
    const request = new AbortController();
    setError('');
    getManagement(1, request.signal).then(({ data }) => {
      if (!request.signal.aborted) setRows((data.daily_plan?.orders ?? []).map(order => ({ ...order, request: createMessageId(), chosen: true })));
    }).catch(problem => { if (!request.signal.aborted) setError(problem instanceof ApiError ? problem.message : t('Chưa kết nối được shop. Vui lòng thử lại.')); });
    return () => request.abort();
  }, [attempt]);

  const list = rows ?? [];
  const started = list.some(row => row.result);
  const chosen = list.filter(row => row.chosen), waiting = chosen.filter(row => !row.result || row.result === 'failed');
  const done = chosen.filter(row => row.result === 'done').length;
  const total = waiting.reduce((sum, row) => sum + row.total_vnd, 0);
  const change = (id: number, changes: Partial<Row>) => setRows(current => current?.map(row => row.id === id ? { ...row, ...changes } : row) ?? null);

  async function approve() {
    if (running.current || !waiting.length) return;
    running.current = true; setBusy(true); setError('');
    let changed = false;
    try {
      for (const row of waiting) {
        if (!mounted.current) break;
        try {
          const { data } = await updateOrder(row.id, { status: 'paid' }, row.version, row.request);
          changed = true;
          change(row.id, { result: data.replayed || data.status === 'paid' ? 'done' : 'changed' });
        } catch (problem) {
          const status = problem instanceof ApiError ? problem.status : 0;
          const refused = [404, 409, 422].includes(status);
          change(row.id, { result: refused ? 'changed' : 'failed' });
          if (refused) continue;
          // The connection or the session is the problem, so the remaining orders would fail as well.
          changed = true;
          setError(problem instanceof ApiError ? problem.message : t('Mất kết nối giữa chừng. Bấm thử lại, đơn đã xác nhận sẽ không bị làm lại.'));
          break;
        }
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
      if (changed) onChanged();
    }
  }

  const allChosen = chosen.length === list.length;
  const footer = !list.length ? null : <>
    {error && started ? <Text accessibilityRole="alert" style={ui.error}>{tr(error)}</Text> : null}
    {busy || started ? <Text accessibilityLiveRegion="polite" style={ui.caption}>{t('Đã xác nhận {done}/{total} đơn', { done: count(done), total: count(chosen.length) })}</Text>
      : <View style={ui.between}><Text style={ui.caption}>{t('Đã chọn {count} đơn', { count: count(chosen.length) })}</Text><Text style={ui.orderAmount}>{money(total)}</Text></View>}
    {waiting.length || !started ? <Tap accessibilityRole="button" accessibilityState={{ disabled: busy || !waiting.length, busy }} disabled={busy || !waiting.length} onPress={() => void approve()}
      style={[ui.primaryButton, (busy || !waiting.length) && { opacity: .55 }]}>
      {busy ? <ActivityIndicator color={BRAND.onOrange} size="small" /> : null}
      <Text style={ui.primaryText}>{busy ? t('Đang xác nhận…') : t(started ? 'Thử lại {count} đơn' : 'Xác nhận {count} đơn', { count: count(waiting.length) })}</Text>
    </Tap> : <Tap accessibilityRole="button" onPress={onClose} style={ui.primaryButton}><Text style={ui.primaryText}>{t('Xong')}</Text></Tap>}
  </>;

  return <EditorSheet visible title={t('Duyệt nhanh đơn chờ')} subtitle={t('Tối đa 10 đơn cũ nhất. Đơn được chọn chuyển sang Chờ lấy hàng, tình trạng thanh toán giữ nguyên.')}
    closeLabel={t('Đóng duyệt đơn')} backdropLabel={t('Đóng')} busy={busy} reduceMotion={reduceMotion} onClose={() => { if (!busy) onClose(); }}
    form={form} scrollTestID="batch-orders" footer={footer}>
    {!rows ? error ? <View style={ui.errorCard}><Text style={ui.error}>{tr(error)}</Text>
      <Tap accessibilityRole="button" onPress={() => setAttempt(value => value + 1)} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Thử lại')}</Text></Tap></View>
      : <View style={ui.center}><ActivityIndicator color={BRAND.orangeInk} /><Text style={ui.loadingText}>{t('Đang tải đơn hàng…')}</Text></View>
      : !list.length ? <View style={ui.center}><Ionicons name="checkmark-circle-outline" size={38} color={IOS.green} /><Text style={ui.loadingText}>{t('Không còn đơn chờ xác nhận')}</Text></View>
      : <View>
        {list.length > 1 && !started ? <Tap accessibilityRole="button" disabled={busy} onPress={() => setRows(list.map(row => ({ ...row, chosen: !allChosen })))} style={[ui.link, { alignSelf: 'flex-end' }]}>
          <Text style={[ui.caption, { color: BRAND.orangeInk, fontWeight: '600' }]}>{allChosen ? t('Bỏ chọn tất cả') : t('Chọn tất cả')}</Text></Tap> : null}
        <View style={ui.grouped}>{list.map((row, index) => <View key={row.id}>
          {index ? <View style={[ui.separator, { marginLeft: 54 }]} /> : null}
          <OrderRow row={row} locked={busy || started} onToggle={() => change(row.id, { chosen: !row.chosen })}
            title={t('Đơn #{id}', { id: row.id })} time={dateTime(row.created_at)} amount={money(row.total_vnd)} />
        </View>)}</View>
      </View>}
  </EditorSheet>;
}

function OrderRow({ row, locked, title, time, amount, onToggle }: { row: Row; locked: boolean; title: string; time: string; amount: string; onToggle: () => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, count } = useI18n();
  const result = row.result === 'done' ? { icon: 'checkmark-circle', color: IOS.green, text: t('Đã xác nhận') }
    : row.result === 'changed' ? { icon: 'alert-circle', color: IOS.amber, text: t('Đơn vừa thay đổi. Mở mục Đơn hàng để xem lại.') }
    : row.result === 'failed' ? { icon: 'refresh-circle', color: IOS.red, text: t('Chưa xác nhận được') } : null;
  const icon = result?.icon ?? (row.chosen ? 'checkbox' : 'square-outline');
  return <Tap accessibilityRole="checkbox" accessibilityLabel={title + ', ' + amount} accessibilityState={{ checked: row.chosen, disabled: locked }}
    disabled={locked} onPress={onToggle} style={[s.row, !row.chosen && { opacity: .6 }]}>
    <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={24} color={result?.color ?? (row.chosen ? BRAND.orange : IOS.tertiary)} />
    <View style={ui.grow}>
      <View style={[ui.between, { alignItems: 'baseline', gap: 8 }]}><Text style={ui.productName}>{title}</Text><Text style={[ui.productName, s.amount]}>{amount}</Text></View>
      {row.title ? <Text numberOfLines={1} style={ui.caption}>{row.title}</Text> : null}
      <Text style={[ui.caption, result && { color: result.color, fontWeight: '600' }]}>{result?.text ?? t('{count} món', { count: count(row.units) }) + ' · ' + time}</Text>
    </View>
  </Tap>;
}

const s = StyleSheet.create({
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, paddingHorizontal: 16 },
  amount: { flexShrink: 0, fontVariant: ['tabular-nums'] },
});
