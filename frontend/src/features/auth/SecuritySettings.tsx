import { useState } from 'react';
import { ActivityIndicator, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { useAuth } from './AuthProvider';

export function SecuritySettings() {
  const auth = useAuth(), { ui, IOS, BRAND } = useTheme(), { t, tr } = useI18n(), [confirm, setConfirm] = useState(false);
  if (!auth?.user) return null;
  const { label, available, reason } = auth.capability;
  return <View style={ui.listCard}>
    <View style={ui.row}><View style={ui.iconTile}><Ionicons name="person-outline" size={20} color={IOS.label} /></View>
      <View style={ui.grow}><Text style={ui.listTitle}>{auth.user.user.username}</Text><Text style={ui.caption}>{auth.user.shop.name}</Text></View></View>
    {reason !== 'web' ? <View style={ui.between}><View style={ui.grow}><Text style={ui.productName}>{t('Mở khóa bằng {method}', { method: tr(label) })}</Text><Text style={ui.caption}>{available ? t('Xác thực khi quay lại ứng dụng.') : reason === 'build' ? t('Khả dụng trong bản cài trên điện thoại.') : t('Thiết lập sinh trắc học trong Cài đặt thiết bị.')}</Text></View><Switch accessibilityLabel={t('Mở khóa bằng {method}', { method: tr(label) })} value={auth.biometric} disabled={auth.busy || !available} onValueChange={value => void auth.changeBiometric(value)} trackColor={{ true: BRAND.orange, false: IOS.fill }} /></View> : null}
    {auth.biometric ? <Tap accessibilityRole="button" disabled={auth.busy} onPress={auth.lock} style={ui.secondaryButton}><Ionicons name="lock-closed-outline" size={18} color={IOS.label} /><Text style={ui.secondaryText}>{t('Khóa ứng dụng')}</Text></Tap> : null}
    {auth.error ? <Text accessibilityRole="alert" style={ui.error}>{tr(auth.error)}</Text> : null}
    {confirm ? <><Text style={ui.productName}>{t('Đăng xuất khỏi tài khoản này?')}</Text><View style={ui.row}>
      <Tap accessibilityRole="button" disabled={auth.busy} onPress={() => setConfirm(false)} style={[ui.secondaryButton, { flex: 1 }]}><Text style={ui.secondaryText}>{t('Ở lại')}</Text></Tap>
      <Tap accessibilityRole="button" accessibilityLabel={t('Xác nhận đăng xuất')} disabled={auth.busy} onPress={() => void auth.signOut()} style={[ui.secondaryButton, ui.dangerButton, { flex: 1 }]}>{auth.busy ? <ActivityIndicator color={IOS.red} /> : <Text style={[ui.secondaryText, ui.dangerText]}>{t('Đăng xuất')}</Text>}</Tap>
    </View></> : <Tap accessibilityRole="button" accessibilityLabel={t('Đăng xuất')} onPress={() => setConfirm(true)} style={ui.secondaryButton}><Text style={[ui.secondaryText, ui.dangerText]}>{t('Đăng xuất')}</Text></Tap>}
  </View>;
}
