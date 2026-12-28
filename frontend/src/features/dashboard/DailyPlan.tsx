import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { createMessageId } from '../../api/chatRequests';
import { updateOrder } from '../../api/sellerPilot';
import { ApiError } from '../../api/client';
import type { ManagementData, PlannedOrder } from '../../api/types';
import { useLanguage } from '../../app/Language';
import { useTheme } from '../../theme/ThemeProvider';
import type { ManagementRoute } from './DashboardScreen';
import { money } from './formatters';

type Row = PlannedOrder & { request: string; state: 'ready' | 'skip' | 'done' | 'retry' | 'changed' };
type Props = {
  plan: NonNullable<ManagementData['daily_plan']>; stale: boolean; onRefresh: () => void;
  onOpen: (route: ManagementRoute) => void; onStore: (path: string) => void;
};

export function DailyPlan({ plan, stale, onRefresh, onOpen, onStore }: Props) {
  const t = useLanguage();
  const { IOS, BRAND, ui } = useTheme();
  // Freeze the reviewed rows across dashboard polls. Never add new orders to an approval.
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const running = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const pending = rows.filter(row => row.state === 'ready' || row.state === 'retry');
  const done = rows.filter(row => row.state === 'done').length;
  const reviewed = rows.some(row => !['ready', 'skip'].includes(row.state));
  const setState = (id: number, state: Row['state']) =>
    setRows(current => current.map(row => row.id === id ? { ...row, state } : row));
  async function approve() {
    if (running.current || stale) return;
    running.current = true;
    setBusy(true);
    try {
      for (const row of pending) {
        if (!active.current) break;
        try {
          const { data } = await updateOrder(row.id, { status: 'paid' }, row.version, row.request);
          setState(row.id, data.status === 'paid' ? 'done' : 'changed');
        } catch (error) {
          setState(row.id, error instanceof ApiError && [404, 409, 422].includes(error.status) ? 'changed' : 'retry');
          if (!(error instanceof ApiError) || [401, 403].includes(error.status)) break;
        }
      }
    } finally {
      running.current = false;
      if (active.current) { setBusy(false); onRefresh(); }
    }
  }
  const labels = {
    inventory: t('Kiểm tra hàng sắp hết', 'Check low stock'),
    orders: t('Duyệt đơn chờ xác nhận', 'Review pending orders'),
    reviews: t('Trả lời đánh giá', 'Reply to reviews'),
  };
  const status = { ready: '☑', skip: '☐', done: '✓', retry: t('Thử lại', 'Retry'), changed: t('Cần xem lại', 'Review again') };
  return <View testID="daily-plan" style={{ marginTop: 14, padding: 16, gap: 10, borderRadius: 20, backgroundColor: IOS.card }}>
    <Text style={{ color: IOS.label, fontWeight: '700', fontSize: 17 }}>{t('Kế hoạch hôm nay', 'Daily plan')}</Text>
    {stale ? <Text style={ui.error}>{t('Cần đồng bộ trước khi duyệt.', 'Refresh before approval.')}</Text> :
      !plan.steps.length ? <Text style={ui.caption}>{t('Không còn việc chờ trong ba nhóm.', 'All three queues are clear.')}</Text> :
      plan.steps.map((step, i) => <Pressable key={step.kind} accessibilityRole="button" disabled={busy}
        onPress={() => step.kind === 'reviews' ? onStore('/seller/reviews?unanswered=1') :
          onOpen(step.kind === 'orders' ? { kind: 'orders', status: 'pending' } : { kind: 'inventory' })}
        style={{ paddingVertical: 9 }}>
        <Text style={{ color: IOS.label }}>{i + 1}. {labels[step.kind]} ({step.count})  ›</Text>
        {!!step.critical && <Text style={ui.caption}>{t('Ưu tiên đánh giá 1–2 sao', 'Prioritize 1–2 star reviews')} ({step.critical})</Text>}
        {step.sample && <Text style={ui.caption}>{step.sample.map(item => item.sku + ' × ' + item.stock).join(' · ')}</Text>}
      </Pressable>)}
    {!rows.length && !stale && plan.orders.length > 0 && <Pressable accessibilityRole="button" style={ui.secondaryButton}
      onPress={() => setRows(plan.orders.map(item => ({ ...item, request: createMessageId(), state: 'ready' })))}>
      <Text style={ui.secondaryText}>{t('Xem trước nhóm đơn', 'Preview orders')} ({plan.orders.length})</Text>
    </Pressable>}
    {rows.length > 0 && <>
      <Text style={ui.caption}>{t('Tối đa 10 đơn cũ nhất. Đơn được chọn sẽ chuyển sang Chờ lấy hàng. Thanh toán giữ nguyên.',
        'Up to 10 oldest orders. Selected orders move to Awaiting pickup. Payment stays unchanged.')}</Text>
      {rows.map(row => <Pressable key={row.id} accessibilityRole="checkbox" accessibilityState={{ checked: row.state !== 'skip' }}
        disabled={busy || reviewed} style={{ paddingVertical: 12, borderBottomWidth: 1, borderColor: IOS.separator }}
        onPress={() => setState(row.id, row.state === 'ready' ? 'skip' : 'ready')}>
        <Text style={{ color: IOS.label }}>{status[row.state]}  #{row.id} · {row.units} {t('món', row.units === 1 ? 'item' : 'items')} · {money(row.total_vnd)}</Text>
      </Pressable>)}
      {(busy || reviewed) && <Text accessibilityLiveRegion="polite" style={ui.caption}>
        {t('Đã xác nhận', 'Confirmed')} {done}/{rows.filter(r => r.state !== 'skip').length}
      </Text>}
      {!!pending.length && !stale && <Pressable accessibilityRole="button" disabled={busy} onPress={approve}
        style={{ padding: 14, alignItems: 'center', backgroundColor: BRAND.orangeSoft, borderRadius: 14 }}>
        <Text style={{ color: BRAND.orangeInk, fontWeight: '700' }}>{busy ? t('Đang xử lý…', 'Processing…') :
          (reviewed ? t('Thử lại', 'Retry') : t('Xác nhận', 'Confirm')) + ' (' + pending.length + ')'}</Text>
      </Pressable>}
      <Pressable accessibilityRole="button" style={ui.secondaryButton} disabled={busy} onPress={() => setRows([])}>
        <Text style={ui.secondaryText}>{t('Đóng', 'Close')}</Text>
      </Pressable>
    </>}
  </View>;
}
