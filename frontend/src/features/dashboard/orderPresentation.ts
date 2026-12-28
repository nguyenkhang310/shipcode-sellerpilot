import type { LIGHT_IOS } from '../../theme/tokens';

type Tone = 'amber' | 'blue' | 'green' | 'red' | 'secondary';
export const ORDER_STATES = [
  { key: 'pending', label: 'Chờ xác nhận', tone: 'amber', icon: 'time-outline' },
  { key: 'paid', label: 'Chờ lấy hàng', tone: 'blue', icon: 'cube-outline' },
  { key: 'shipped', label: 'Đang giao', tone: 'blue', icon: 'car-outline' },
  { key: 'delivered', label: 'Đã giao', tone: 'green', icon: 'checkmark-circle-outline' },
  { key: 'cancelled', label: 'Đã hủy', tone: 'red', icon: 'close-circle-outline' },
  { key: 'returned', label: 'Đã hoàn hàng', tone: 'secondary', icon: 'return-down-back-outline' },
] as const satisfies readonly { key: string; label: string; tone: Tone; icon: string }[];

export const orderState = (status: string) => ORDER_STATES.find(item => item.key === status);

export function orderTone(status: string, colors: typeof LIGHT_IOS) {
  const tone: Tone = orderState(status)?.tone || 'secondary';
  return { color: colors[tone], soft: tone === 'secondary' ? colors.fill : colors[`${tone}Soft`] };
}
