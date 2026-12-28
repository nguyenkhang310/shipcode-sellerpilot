import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Text, TextInput, View } from 'react-native';
import { useReducedMotion } from '../../components/layout/useReducedMotion';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { EditorSheet } from './EditorSheet';
import { ApiError } from '../../api/client';
import { createMessageId } from '../../api/chatRequests';
import { archiveProduct, getProduct, updateProduct } from '../../api/sellerPilot';
import { ProductChanges, ProductDetail } from '../../api/types';
import { ProductThumbnail } from '../../components/ui/ProductThumbnail';
import { useFormScroll } from '../../components/layout/useFormScroll';
import { useTheme } from '../../theme/ThemeProvider';

type Form = { name: string; description: string; price_vnd: string; stock: string };
const labels = { name: 'Tên sản phẩm', description: 'Mô tả sản phẩm', price_vnd: 'Giá bán (₫)', stock: 'Tồn kho' } as const;
const readNumber = (value: string) => /^(?:\d+|\d{1,3}(?:[.,]\d{3})+)$/.test(value.trim()) ? Number(value.replace(/[.,]/g, '').trim()) : NaN;

export function ProductEditor({ id, onClose, onUpdated }: { id: number | null; onClose: () => void; onUpdated: () => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, money, count } = useI18n();
  const reduceMotion = useReducedMotion();
  const formScroll = useFormScroll();
  const [product, setProduct] = useState<ProductDetail | null>(null), [variantId, setVariantId] = useState<number | null>(null);
  const [form, setForm] = useState<Form>({ name: '', description: '', price_vnd: '', stock: '' });
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [review, setReview] = useState(false);
  const [error, setError] = useState(''), [conflict, setConflict] = useState(false), [discard, setDiscard] = useState(false), [reload, setReload] = useState(0);
  const saving = useRef(false), operation = useRef<{ fingerprint: string; id: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setProduct(null); setError(''); setReview(false); setRemoving(false); setConflict(false); setDiscard(false); setVariantId(null); operation.current = null;
    if (id === null) { setLoading(false); return; }
    setLoading(true);
    getProduct(id, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      setProduct(data); setForm({ name: data.name, description: data.description || '', price_vnd: String(data.price_vnd), stock: String(data.stock) });
    }).catch(e => { if (!controller.signal.aborted) setError(e instanceof ApiError ? e.message : t('Chưa tải được sản phẩm.')); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, reload]);
  useEffect(() => { formScroll.scroll.ref.current?.scrollTo({ y: 0, animated: false }); }, [review, removing]);
  const target = product?.variants.find(variant => variant.id === variantId) || product;
  const commerceEditable = Boolean(product && (!product.variants.length || variantId !== null));
  const changes: ProductChanges = {};
  if (product && target) {
    if (form.name !== product.name && form.name.trim() !== product.name) changes.name = form.name.trim();
    if (product.editable_fields.includes('description') && form.description !== (product.description || '') && form.description.trim() !== (product.description || '')) changes.description = form.description.trim();
    if (commerceEditable) {
      if (readNumber(form.price_vnd) !== target.price_vnd) changes.price_vnd = readNumber(form.price_vnd);
      if (readNumber(form.stock) !== target.stock) changes.stock = readNumber(form.stock);
    }
  }
  const changed = Object.keys(changes).length > 0;
  const close = () => {
    if (saving.current) return;
    if (removing) setRemoving(false);
    else if (changed) setDiscard(true);
    else onClose();
  };
  const validate = () => {
    if ('name' in changes && (form.name.trim().length < 3 || form.name.trim().length > 200)) return t('Tên sản phẩm cần từ 3 đến 200 ký tự.');
    if ('description' in changes && form.description.trim().length > 10000) return t('Mô tả không vượt quá 10.000 ký tự.');
    if ('price_vnd' in changes && (!Number.isSafeInteger(readNumber(form.price_vnd)) || readNumber(form.price_vnd) < 1000 || readNumber(form.price_vnd) > 1_000_000_000)) return t('Giá bán cần là số nguyên từ 1.000 đến 1.000.000.000 ₫.');
    if ('stock' in changes && (!Number.isSafeInteger(readNumber(form.stock)) || readNumber(form.stock) < 0 || readNumber(form.stock) > 1_000_000)) return t('Tồn kho cần là số nguyên từ 0 đến 1.000.000.');
    return '';
  };
  const inspect = () => { const issue = validate(); setError(issue); if (!issue && changed && !conflict) { formScroll.release(); Keyboard.dismiss(); setReview(true); } };
  const save = async () => {
    if (!product || saving.current || (!changed && !removing) || conflict) return;
    const issue = removing ? '' : validate(); if (issue) { setError(issue); setReview(false); return; }
    const fingerprint = JSON.stringify([product.version, removing, variantId, changes]);
    if (operation.current?.fingerprint !== fingerprint) operation.current = { fingerprint, id: createMessageId() };
    saving.current = true; setBusy(true); setError('');
    try {
      if (removing) await archiveProduct(product.id, product.version, operation.current.id);
      else await updateProduct(product.id, changes, product.version, operation.current.id, variantId);
      onUpdated(); onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Chưa nhận được kết quả. Bạn có thể thử lại cùng yêu cầu.'));
      if (e instanceof ApiError && e.status === 409) setConflict(true);
    } finally { saving.current = false; setBusy(false); }
  };
  const beforeValue = (field: keyof Form) => field === 'name' || field === 'description' ? product?.[field] : target?.[field];
  const showValue = (key: keyof Form, value: string | number | null | undefined) => key === 'price_vnd' ? money(Number(value)) : key === 'stock' ? count(Number(value)) : value || t('Trống');
  const footer = product ? removing ? <View style={ui.row}>
    <Tap accessibilityRole="button" disabled={busy} onPress={() => setRemoving(false)} style={[ui.secondaryButton, { flex: 1 }]}><Text style={ui.secondaryText}>{t('Quay lại')}</Text></Tap>
    <Tap accessibilityRole="button" disabled={busy || conflict} onPress={() => void save()} style={[ui.secondaryButton, ui.dangerButton, { flex: 1.4, opacity: conflict ? .5 : 1 }]}>
      {busy ? <ActivityIndicator color={IOS.red} /> : <Text style={[ui.secondaryText, ui.dangerText]}>{t('Xác nhận xóa')}</Text>}
    </Tap>
  </View> : discard ? <><Text style={ui.productName}>{t('Bỏ những thay đổi chưa lưu?')}</Text><View style={ui.row}>
    <Tap accessibilityRole="button" onPress={() => setDiscard(false)} style={[ui.secondaryButton, { flex: 1 }]}><Text style={ui.secondaryText}>{t('Tiếp tục sửa')}</Text></Tap>
    <Tap accessibilityRole="button" onPress={onClose} style={[ui.secondaryButton, ui.dangerButton, { flex: 1 }]}><Text style={[ui.secondaryText, ui.dangerText]}>{t('Bỏ thay đổi')}</Text></Tap>
  </View></> : <>
    <Tap accessibilityRole="button" disabled={!changed || busy || conflict} onPress={review ? () => void save() : inspect} style={[ui.primaryButton, (!changed || conflict) && { opacity: .4 }]}>{busy ? <ActivityIndicator color={BRAND.onOrange} /> : <Text style={ui.primaryText}>{review ? t('Xác nhận lưu sản phẩm') : t('Xem thay đổi sản phẩm')}</Text>}</Tap>
    {review ? <Tap accessibilityRole="button" disabled={busy} onPress={() => { setReview(false); setError(''); }} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Chỉnh lại sản phẩm')}</Text></Tap> : null}
  </> : null;
  // A long description scrolls inside its box, which must fit above the keyboard with its label.
  const longest = Math.max(96, Math.min(260, (formScroll.height || 320) - 60));
  return <EditorSheet visible={id !== null} title={review ? t('Xem lại sản phẩm') : t('Sửa sản phẩm')} subtitle={product?.sku || t('Đang tải chi tiết')}
    closeLabel={t('Đóng sửa sản phẩm')} backdropLabel={t('Đóng nền sửa sản phẩm')} busy={busy} reduceMotion={reduceMotion}
    onClose={close} form={formScroll} scrollTestID="product-editor-scroll" footer={footer}>
    {loading ? <ActivityIndicator style={{ margin: 30 }} color={BRAND.orangeInk} /> : null}
    {product ? <>
      <View style={[ui.card, ui.row]}><ProductThumbnail uri={product.image_url} size={56} radius={16} label={product.name} /><View style={ui.grow}><Text numberOfLines={2} style={ui.productName}>{product.name}</Text><Text style={ui.caption}>{product.variants.length ? t('{count} phân loại', { count: product.variants.length }) : t('Sản phẩm không có phân loại')}</Text></View></View>
      {removing ? <View style={[ui.card, { gap: 8 }]}><Text accessibilityRole="header" style={ui.listTitle}>{t('Xóa khỏi gian hàng?')}</Text>
        <Text style={ui.caption}>{t('Người mua sẽ không thể đặt sản phẩm và các phân loại của nó. Lịch sử đơn hàng được giữ lại.')}</Text>
        {changed ? <Text style={ui.caption}>{t('Những thay đổi chưa lưu sẽ bị bỏ.')}</Text> : null}
      </View> : !review ? <>
        {product.variants.length ? <View style={[ui.card, { gap: 4 }]}><Text style={ui.listTitle}>{t('Chọn phân loại để sửa giá / tồn')}</Text>
          {[{ id: null, sku: t('Nội dung chung'), title: '', is_active: true }, ...product.variants].map((variant, index) => { const checked = variantId === variant.id; return <Tap key={variant.id ?? 'parent'} accessibilityRole="radio" accessibilityLabel={t('Sửa {name}', { name: variant.sku })} accessibilityState={{ checked }} aria-checked={checked} disabled={busy} onPress={() => {
            if ('price_vnd' in changes || 'stock' in changes) { setError(t('Giá / tồn của SKU hiện tại đang được sửa. Lưu hoặc khôi phục giá trị cũ trước khi đổi phân loại.')); return; }
            const next = product.variants.find(item => item.id === variant.id) || product;
            setVariantId(variant.id); setForm(previous => ({ ...previous, price_vnd: String(next.price_vnd), stock: String(next.stock) })); setError('');
          }} style={[ui.between, { borderTopWidth: index ? 1 : 0, borderColor: IOS.separator, paddingVertical: 10, minHeight: 50 }]}><View style={ui.grow}><Text style={ui.productName}>{variant.sku}</Text>{variant.title ? <Text style={ui.caption}>{variant.title}{!variant.is_active ? ' · ' + t('Đã ẩn') : ''}</Text> : null}</View><Ionicons name={checked ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={checked ? BRAND.orange : IOS.tertiary} /></Tap>; })}
          <Text style={ui.caption}>{t('Tên và mô tả dùng chung cho tất cả phân loại. Mỗi lần lưu điều chỉnh giá / tồn của một SKU.')}</Text>
        </View> : null}
        <View style={[ui.card, { gap: 16 }]}>{(Object.keys(labels) as (keyof Form)[]).map(field => {
          const editable = product.editable_fields.includes(field) && (!['price_vnd', 'stock'].includes(field) || commerceEditable);
          return <View key={field} style={{ gap: 7 }}><Text style={ui.fieldLabel}>{t(labels[field])}</Text>{editable ? <TextInput {...formScroll.field} accessibilityLabel={t(labels[field])} value={form[field]} editable={!busy} onChangeText={value => { setForm(previous => ({ ...previous, [field]: value })); setError(''); }} multiline={field === 'description' || field === 'name'} keyboardType={field === 'price_vnd' || field === 'stock' ? 'number-pad' : 'default'} maxLength={field === 'name' ? 200 : field === 'description' ? 10000 : 16} style={[ui.field, { minHeight: field === 'description' ? Math.min(150, longest) : 52, maxHeight: field === 'description' ? longest : field === 'name' ? 104 : 52 }]} /> : <Text style={ui.productName}>{field === 'price_vnd' || field === 'stock' ? t('Chọn phân loại bên trên') : t('Shop chưa hỗ trợ trường này')}</Text>}</View>;
        })}</View>
        {product.status !== 'archived' ? <Tap accessibilityRole="button" disabled={busy || conflict} onPress={() => {
          formScroll.release(); Keyboard.dismiss(); setError(''); setRemoving(true);
        }} style={[ui.secondaryButton, ui.dangerButton]}><Text style={[ui.secondaryText, ui.dangerText]}>{t('Xóa sản phẩm')}</Text></Tap> : null}
      </> : <View style={[ui.card, { gap: 18 }]}>
        {variantId !== null ? <Text style={ui.caption}>{t('Phân loại: {name}', { name: product.variants.find(item => item.id === variantId)?.sku || '' })}</Text> : null}
        {(Object.keys(changes) as (keyof Form)[]).map(field => <View key={field} style={{ gap: 4 }}><Text style={ui.fieldLabel}>{t(labels[field])}</Text><Text selectable style={[ui.caption, { textDecorationLine: 'line-through' }]}>{showValue(field, beforeValue(field))}</Text><Text selectable style={[ui.productName, { fontWeight: field === 'description' ? '400' : '600' }]}>{showValue(field, changes[field])}</Text></View>)}
        {product.variants.length && ('name' in changes || 'description' in changes) ? <Text style={ui.caption}>{t('Tên / mô tả mới áp dụng cho toàn bộ phân loại của sản phẩm.')}</Text> : null}
      </View>}
    </> : null}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{tr(error)}</Text> : null}
    {conflict || !product && !loading ? <Tap accessibilityRole="button" disabled={busy} onPress={() => setReload(value => value + 1)} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Tải lại sản phẩm')}</Text></Tap> : null}
  </EditorSheet>;
}
