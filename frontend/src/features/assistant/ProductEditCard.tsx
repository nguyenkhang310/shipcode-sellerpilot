import { useLanguage } from '../../app/Language';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SystemIcon } from '../../components/ui/SystemIcon';
import { ProductEditProposal } from '../../api/types';
import { useTheme } from '../../theme/ThemeProvider';
import { money, count } from '../dashboard/formatters';

export function ProductEditCard({ proposal, busy, error, onDecide }: {
  proposal: ProductEditProposal; busy: boolean; error?: string;
  onDecide: (choice: 'confirm' | 'reject') => void;
}) {
  const t = useLanguage();
  const labels = { name: t('Tiêu đề', 'Title'), description: t('Mô tả', 'Description'), price_vnd: t('Giá bán', 'Price'), stock: t('Tồn kho', 'Stock') };
  const status = { pending: t('Xem trước thay đổi', 'Preview changes'), executing: t('Đang đối chiếu với shop', 'Checking store'), approved: t('Đã cập nhật trên shop', 'Updated in store'), rejected: t('Đã bỏ qua', 'Skipped'), conflict: t('Dữ liệu đã đổi · Cần tạo đề xuất mới', 'Data changed · Create a new proposal') };
  const { ui, IOS, BRAND } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const removing = proposal.action === 'archive';
  const format = (field: string, value: string | number | null) => value === null || value === '' ? 'Chưa có' :
    field === 'price_vnd' ? money(Number(value)) : field === 'stock' ? count(Number(value)) + ' sản phẩm' : String(value);
  const hasLongText = proposal.changes.some(change => String(change.before ?? '').length > 180 || String(change.after).length > 180);
  return <View style={ui.proposal}>
    <View style={ui.proposalBody}>
      <Text style={ui.proposalKicker}>{removing && proposal.status === 'pending' ? t('Xóa khỏi gian hàng', 'Remove from store') :
        removing && proposal.status === 'approved' ? t('Đã xóa khỏi gian hàng', 'Removed from store') : status[proposal.status]}</Text>
      <Text style={ui.listTitle}>{proposal.product_name}</Text>
      {proposal.sku ? <Text style={ui.caption}>SKU {proposal.sku}</Text> : null}
      {removing && proposal.status === 'pending' ? <Text style={ui.caption}>{t('Lịch sử đơn hàng được giữ lại.', 'Past orders will be preserved.')}</Text> : null}
      {proposal.shared_content ? <Text style={[ui.caption, { marginTop: 7 }]}>{t('Tiêu đề và mô tả dùng chung cho các phân loại.', 'Title and description apply to all variants.')}</Text> : null}
      {proposal.changes.map(change => <View key={change.field} style={{ paddingTop: 15, gap: 6 }}>
        <Text style={[ui.productName, { fontWeight: '600' }]}>{labels[change.field]}</Text>
        <Text numberOfLines={expanded ? undefined : 3} style={[ui.caption, { color: IOS.secondary }]}>Hiện tại: {format(change.field, change.before)}</Text>
        <View style={{ borderLeftWidth: 2, borderColor: BRAND.gold, paddingLeft: 10 }}>
          <Text selectable numberOfLines={expanded ? undefined : 5} style={[ui.productName, { lineHeight: 23 }]}>{format(change.field, change.after)}</Text>
        </View>
      </View>)}
      {hasLongText ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={ui.textLink}>{expanded ? t('Thu gọn', 'Collapse') : t('Xem toàn bộ nội dung', 'Show all')}</Text></Pressable> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
    </View>
    {proposal.status === 'pending' || proposal.status === 'executing' ? <View style={ui.proposalActions}>
      {proposal.status === 'pending' ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => onDecide('reject')} style={[ui.secondaryButton, { flex: 1 }]}><Text style={ui.secondaryText}>{t('Bỏ qua', 'Skip')}</Text></Pressable> : null}
      <Pressable accessibilityRole="button" accessibilityLabel={removing ? 'Xác nhận xóa ' + proposal.product_name : 'Xác nhận sửa sản phẩm SKU ' + proposal.sku} disabled={busy} onPress={() => onDecide('confirm')} style={[removing ? ui.secondaryButton : ui.primaryButton, { flex: 1.6 }, removing && {backgroundColor: IOS.redSoft}, busy && { opacity: .55 }]}>
        {busy ? <ActivityIndicator color={removing ? IOS.red : '#FFF'} /> : <SystemIcon name={removing ? 'trash-outline' : 'checkmark'} size={18} color={removing ? IOS.red : '#FFF'} />}<Text style={removing ? [ui.secondaryText, {color: IOS.red}] : ui.primaryText}>{proposal.status === 'executing' ? t('Kiểm tra lại kết quả', 'Check result') : removing ? t('Xác nhận xóa', 'Confirm removal') : t('Xác nhận sửa', 'Confirm changes')}</Text>
      </Pressable>
    </View> : null}
  </View>;
}
