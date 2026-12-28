import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ProductDraft } from '../../api/types';
import { productDraftImageUrl } from '../../api/sellerPilot';
import { ProtectedImage } from '../../components/ui/ProtectedImage';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';

const labels = { collecting: 'Bản nháp', ready: 'Sẵn sàng kiểm tra', filled: 'Đã điền form · Chưa đăng',
  published: 'Đã đăng lên gian hàng', cancelled: 'Đã hủy bản nháp', conflict: 'Cần kiểm tra lại' } as const;

export function ProductDraftCard({ draft, busy, saving, error, browser, onDecide }: {
  draft: ProductDraft; busy: boolean; saving: boolean; error?: string; browser: boolean;
  onDecide: (choice: 'publish' | 'cancel') => void;
}) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, count, money } = useI18n();
  const [selected, setSelected] = useState(''), [expanded, setExpanded] = useState(false);
  const images = draft.status === 'cancelled' ? [] : draft.preview_urls?.length ? draft.preview_urls : draft.preview_url ? [draft.preview_url] : [];
  const preview = images.includes(selected) ? selected : images[0];
  const longDescription = Boolean(draft.description && (draft.description.length > 160 || draft.description.split('\n').length > 3));
  const facts = [
    draft.category_name ? [t('Ngành hàng'), draft.category_name] : null,
    draft.stock !== null ? [t('Tồn kho'), count(draft.stock)] : null,
    draft.sku ? ['SKU', draft.sku] : null,
  ].filter(fact => fact !== null);
  const refill = browser && draft.status === 'filled';
  return <View testID="product-draft-card" style={ui.proposal}>
    {preview ? <ProtectedImage testID="draft-main-image" accessibilityLabel={t('Ảnh sản phẩm đang xem')} source={{ uri: productDraftImageUrl(preview) }} style={ui.draftImage} resizeMode="contain" /> : null}
    {images.length > 1 ? <ScrollView testID="draft-image-gallery" horizontal style={ui.draftGalleryScroller} showsHorizontalScrollIndicator={false} contentContainerStyle={ui.draftGallery}>{images.map((uri, index) => <Tap key={uri} accessibilityRole="button" accessibilityLabel={t('Xem ảnh sản phẩm {index}', { index: index + 1 })} accessibilityState={{ selected: uri === preview }} onPress={() => setSelected(uri)}><ProtectedImage source={{ uri: productDraftImageUrl(uri) }} style={[ui.draftThumbnail, uri === preview && { borderColor: BRAND.orange }]} resizeMode="cover" /></Tap>)}</ScrollView> : null}
    <View style={ui.proposalBody}>
      <Text style={ui.proposalKicker}>{t(labels[draft.status])}</Text>
      <Text style={draft.name ? ui.listTitle : ui.caption}>{draft.name || t('Sản phẩm mới')}</Text>
      {draft.price_vnd !== null ? <Text style={ui.newPrice}>{money(draft.price_vnd)}</Text> : null}
      {draft.description ? <Text testID="draft-description" selectable numberOfLines={expanded ? undefined : 4} style={[ui.caption, { fontSize: 15, lineHeight: 22, color: IOS.label }]}>{draft.description}</Text> : null}
      {longDescription ? <Tap accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={ui.link}><Text style={ui.linkText}>{expanded ? t('Thu gọn mô tả') : t('Xem toàn bộ mô tả')}</Text></Tap> : null}
      {facts.length ? <View style={{ marginTop: 4 }}>{facts.map(([label, value]) => <View key={label} style={[ui.detailLine, { minHeight: 38, borderTopWidth: StyleSheet.hairlineWidth, borderColor: IOS.separator }]}><Text style={ui.caption}>{label}</Text><Text selectable style={[ui.caption, { flexShrink: 1, color: IOS.label, textAlign: 'right' }]}>{value}</Text></View>)}</View> : null}
      {error ? <Text accessibilityRole="alert" style={ui.error}>{tr(error)}</Text> : null}
    </View>
    {['collecting', 'ready'].includes(draft.status) || refill ? <View style={ui.proposalActions}>
      <Tap accessibilityRole="button" accessibilityLabel={t('Hủy bản nháp sản phẩm')} disabled={busy} onPress={() => onDecide('cancel')} style={[ui.secondaryButton, { flex: 1, paddingHorizontal: 8 }]}><Text style={ui.secondaryText}>{t('Hủy')}</Text></Tap>
      {draft.status === 'ready' || refill ? <Tap accessibilityRole="button" accessibilityLabel={browser ? t('Điền bản nháp vào form người bán') : t('Đăng sản phẩm lên gian hàng')} disabled={busy} onPress={() => onDecide('publish')} style={[ui.primaryButton, { flex: 1.7, paddingHorizontal: 8 }, busy && { opacity: .55 }]}>{saving ? <ActivityIndicator color={BRAND.onOrange} size="small" /> : <Text style={ui.primaryText}>{browser ? refill ? t('Điền lại vào form') : t('Điền vào form') : t('Đăng sản phẩm')}</Text>}</Tap> : null}
    </View> : null}
  </View>;
}
