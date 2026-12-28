import type { ShopNotification } from '../../api/types';
import type { useI18n } from '../../i18n/LanguageProvider';
import type { ManagementRoute } from '../dashboard/DashboardScreen';

export type NotificationKind = ShopNotification['kind'];
type I18n = Pick<ReturnType<typeof useI18n>, 't' | 'count' | 'money'>;

export const NOTIFICATION_ICONS = { orders: 'receipt-outline', inventory: 'cube-outline', reviews: 'star-outline' } as const;
export const isNotificationKind = (value: unknown): value is NotificationKind => typeof value === 'string' && value in NOTIFICATION_ICONS;

export function notificationText(item: ShopNotification, { t, count, money }: I18n): { title: string; body: string } {
  const number = { count: count(item.count) };
  if (item.kind === 'orders') {
    const more = item.count - Math.min(item.ids.length, 3);
    return { title: t('{count} đơn mới chờ xác nhận', number),
      body: item.ids.slice(0, 3).map(id => '#' + id).join(', ') + (more > 0 ? ' +' + count(more) : '') + ' · ' + money(item.total_vnd) };
  }
  if (item.kind === 'inventory') return {
    title: item.items.every(product => product.stock <= 0) ? t('{count} sản phẩm vừa hết hàng', number) : t('{count} sản phẩm sắp hết', number),
    body: item.items.slice(0, 2).map(product => product.stock > 0 ? t('{sku} còn {stock}', { sku: product.sku, stock: count(product.stock) }) : t('{sku} đã hết', { sku: product.sku })).join(' · '),
  };
  return { title: t('{count} đánh giá 1–2 sao mới', number), body: item.items.map(review => review.name).slice(0, 2).join(' · ') };
}

export function openNotification(kind: NotificationKind, onOpen: (route: ManagementRoute) => void, onStore: (path: string) => void) {
  if (kind === 'reviews') onStore('/seller/reviews?unanswered=1');
  else onOpen(kind === 'orders' ? { kind: 'orders', status: 'pending' } : { kind: 'inventory' });
}
