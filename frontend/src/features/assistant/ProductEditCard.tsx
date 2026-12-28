import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { ProductEditProposal } from '../../api/types';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';

const labels = { name: 'Tiêu đề', description: 'Mô tả', price_vnd: 'Giá bán', stock: 'Tồn kho' } as const;
const status = { pending: 'Xem trước thay đổi', executing: 'Đang đối chiếu với shop', approved: 'Đã cập nhật trên shop', rejected: 'Đã bỏ qua', conflict: 'Dữ liệu đã đổi · Cần tạo đề xuất mới' } as const;

export function ProductEditCard({ proposal, busy, error, onDecide }: {
  proposal: ProductEditProposal; busy: boolean; error?: string;
  onDecide: (choice: 'confirm' | 'reject') => void;
}) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, count, money } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const removing = proposal.action === 'archive';
  const format = (field: string, value: string | number | null) => value === null || value === '' ? t('Chưa có') :
    field === 'price_vnd' ? money(Number(value)) : field === 'stock' ? t('{count} sản phẩm', { count: count(Number(value)) }) : String(value);
  const hasLongText = proposal.changes.some(change => String(change.before ?? '').length > 180 || String(change.after).length > 180);
  return <View testID="product-edit-card" style={ui.proposal}>
    <View style={ui.proposalBody}>
      <Text style={[ui.proposalKicker, removing && ui.dangerText]}>{removing && proposal.status === 'pending' ? t('Xóa khỏi gian hàng') :
        removing && proposal.status === 'approved' ? t('Đã xóa khỏi gian hàng') : t(status[proposal.status])}</Text>
      <Text style={ui.listTitle}>{proposal.product_name}</Text>
      {proposal.sku ? <Text style={ui.caption}>SKU {proposal.sku}</Text> : null}
      {removing && proposal.status === 'pending' ? <Text style={ui.caption}>{t('Lịch sử đơn hàng được giữ lại.')}</Text> : null}
      {proposal.shared_content ? <Text style={ui.caption}>{t('Tiêu đề và mô tả dùng chung cho các phân loại.')}</Text> : null}
      {proposal.changes.map(change => <View key={change.field} style={{ paddingTop: 13, marginTop: 5, gap: 5, borderTopWidth: StyleSheet.hairlineWidth, borderColor: IOS.separator }}>
        <Text style={ui.fieldLabel}>{t(labels[change.field])}</Text>
        <Text numberOfLines={expanded ? undefined : 3} style={[ui.caption, { textDecorationLine: change.before ? 'line-through' : 'none' }]}>{format(change.field, change.before)}</Text>
        <Text selectable numberOfLines={expanded ? undefined : 5} style={[ui.productName, change.field !== 'description' && { fontWeight: '600' }]}>{format(change.field, change.after)}</Text>
      </View>)}
      {hasLongText ? <Tap accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={ui.link}><Text style={ui.linkText}>{expanded ? t('Thu gọn') : t('Xem toàn bộ nội dung')}</Text></Tap> : null}
      {error ? <Text accessibilityRole="alert" style={ui.error}>{tr(error)}</Text> : null}
    </View>
    {proposal.status === 'pending' || proposal.status === 'executing' ? <View style={ui.proposalActions}>
      {proposal.status === 'pending' ? <Tap accessibilityRole="button" disabled={busy} onPress={() => onDecide('reject')} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8 }]}><Text style={ui.secondaryText}>{t('Bỏ qua')}</Text></Tap> : null}
      <Tap accessibilityRole="button" accessibilityLabel={removing ? t('Xác nhận xóa {name}', { name: proposal.product_name }) : t('Xác nhận sửa sản phẩm SKU {sku}', { sku: proposal.sku })} disabled={busy} onPress={() => onDecide('confirm')} style={[removing ? [ui.secondaryButton, ui.dangerButton] : ui.primaryButton, { flex: 1.6, paddingHorizontal: 8 }, busy && { opacity: .55 }]}>
        {busy ? <ActivityIndicator color={removing ? IOS.red : BRAND.onOrange} /> : <Text style={removing ? [ui.secondaryText, ui.dangerText] : ui.primaryText}>{proposal.status === 'executing' ? t('Kiểm tra lại kết quả') : removing ? t('Xác nhận xóa') : t('Xác nhận sửa')}</Text>}
      </Tap>
    </View> : null}
  </View>;
}
