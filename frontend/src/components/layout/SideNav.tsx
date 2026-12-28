import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Image, Text, View } from 'react-native';
import { useAuth } from '../../features/auth/AuthProvider';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { BrandLogo } from '../ui/BrandLogo';
import { InterfaceIcon } from '../ui/InterfaceIcon';
import { Tap } from '../ui/Tap';
import { AccountAvatar, Wordmark } from './Brand';
import { ASSISTANT_LOGO, NAV_ITEMS, type MainTab } from './navItems';

/** Desktop navigation. It replaces the dock and keeps the same tabs in the same order. */
export const SideNav = memo(function SideNav({ tab, onTab, onProfile }: { tab: MainTab; onTab: (tab: MainTab) => void; onProfile: () => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const { t } = useI18n();
  const user = useAuth()?.user;
  return <View testID="side-nav" style={ui.sidebar}>
    <View style={[ui.row, { gap: 10, paddingHorizontal: 8, marginBottom: 22 }]}><BrandLogo size={42} /><Wordmark size={23} /></View>
    <View accessibilityRole="tablist" style={{ gap: 4 }}>{NAV_ITEMS.map(item => {
      const active = tab === item.key, assistant = item.key === 'assistant';
      return <Tap key={item.key} accessibilityRole="tab" accessibilityLabel={assistant ? 'SellerPilot' : t(item.label)}
        accessibilityState={{ selected: active }} aria-selected={active} onPress={() => onTab(item.key)}
        style={[ui.sidebarItem, active && { backgroundColor: BRAND.orangeSoft }]}>
        {assistant ? <Image source={ASSISTANT_LOGO} resizeMode="contain" style={{ width: 26, height: 26, borderRadius: 13, marginHorizontal: -2 }} />
          : <InterfaceIcon name={item.icon} size={22} color={active ? BRAND.orangeInk : IOS.secondary} />}
        <Text style={[ui.sidebarText, active && { color: BRAND.orangeInk, fontWeight: '600' }]}>{t(item.label)}</Text>
      </Tap>;
    })}</View>
    <View style={{ flex: 1 }} />
    <Tap accessibilityRole="button" accessibilityLabel={t('Cài đặt shop và giao diện')} onPress={onProfile} style={[ui.sidebarItem, { paddingHorizontal: 8, backgroundColor: IOS.raised, minHeight: 58, borderRadius: 20 }]}>
      <AccountAvatar />
      <View style={ui.grow}><Text numberOfLines={1} style={[ui.sidebarText, { fontWeight: '600' }]}>{user?.user.username || 'SellerPilot'}</Text>
        <Text numberOfLines={1} style={[ui.caption, { fontSize: 13, lineHeight: 18 }]}>{user?.shop.name || t('Gian hàng của bạn')}</Text></View>
      <Ionicons name="chevron-forward" size={15} color={IOS.secondary} />
    </Tap>
  </View>;
});
