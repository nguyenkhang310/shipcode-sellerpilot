import { ActivityIndicator, Text, View } from 'react-native';
import { PriceProposal } from '../../api/types';
import { SystemIcon } from '../../components/ui/SystemIcon';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';

const labels = { approved: 'Đã cập nhật trên shop', rejected: 'Đã bỏ qua · Giá giữ nguyên', conflict: 'Giá đã thay đổi · Cần tạo đề xuất mới', pending: 'Chờ xác nhận' } as const;

export function PriceProposalCard({ proposal, busy, saving, error, onDecide }: {
  proposal: PriceProposal; busy: boolean; saving: boolean; error?: string; onDecide: (choice: 'confirm' | 'reject') => void;
}) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, money } = useI18n();
  return <View testID="price-proposal-card" style={ui.proposal}>
    <View style={ui.proposalBody}>
      <Text style={ui.proposalKicker}>{t(labels[proposal.status])}</Text>
      <Text style={ui.listTitle}>{proposal.product_name}</Text>
      <Text style={ui.caption}>SKU {proposal.sku}</Text>
      <View style={ui.priceRow}>
        <Text style={ui.oldPrice}>{money(proposal.old_price_vnd)}</Text>
        <SystemIcon name="arrow-forward" size={17} color={IOS.secondary} />
        <Text style={ui.newPrice}>{money(proposal.new_price_vnd)}</Text>
      </View>
      {error ? <Text accessibilityRole="alert" style={ui.error}>{tr(error)}</Text> : null}
    </View>
    {proposal.status === 'pending' ? <View style={ui.proposalActions}>
      <Tap accessibilityRole="button" disabled={busy} onPress={() => onDecide('reject')} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8 }]}><Text style={ui.secondaryText}>{t('Bỏ qua')}</Text></Tap>
      <Tap accessibilityRole="button" accessibilityLabel={t('Xác nhận đổi giá SKU {sku}', { sku: proposal.sku })} disabled={busy} onPress={() => onDecide('confirm')} style={[ui.primaryButton, { flex: 1.6, paddingHorizontal: 8 }, busy && { opacity: .55 }]}>
        {saving ? <ActivityIndicator color={BRAND.onOrange} size="small" /> : <Text style={ui.primaryText}>{t('Xác nhận đổi giá')}</Text>}
      </Tap>
    </View> : null}
  </View>;
}
