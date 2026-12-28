import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';

export function OrderChatAction({ action, onOpen }: { action: unknown; onOpen: (id: number) => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const { t } = useI18n();
  if (!action || typeof action !== 'object' || !('id' in action)
      || typeof action.id !== 'number' || !Number.isSafeInteger(action.id) || action.id <= 0) return null;
  const id = action.id;
  return <Tap accessibilityRole="button" accessibilityLabel={t('Mở chi tiết đơn #{id}', { id })} onPress={() => onOpen(id)}
    style={[ui.proposal, ui.row, { padding: 14 }]}>
    <View style={[ui.iconTile, { backgroundColor: BRAND.orangeSoft }]}><Ionicons name="receipt-outline" size={20} color={BRAND.orangeInk} /></View>
    <View style={ui.grow}><Text style={ui.listTitle}>{t('Đơn #{id}', { id })}</Text><Text style={ui.caption}>{t('Theo dõi và xử lý đơn')}</Text></View>
    <Ionicons name="chevron-forward" size={17} color={IOS.tertiary} />
  </Tap>;
}
