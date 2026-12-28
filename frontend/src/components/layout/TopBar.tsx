import { Text, View } from 'react-native';
import { useAuth } from '../../features/auth/AuthProvider';
import { useI18n } from '../../i18n/LanguageProvider';
import { isChinese } from '../../i18n/languages';
import { useTheme } from '../../theme/ThemeProvider';
import { BrandLogo } from '../ui/BrandLogo';
import { GlassSurface } from '../ui/LiquidGlass';
import { SystemIcon } from '../ui/SystemIcon';
import { Tap } from '../ui/Tap';
import { AccountAvatar, Wordmark } from './Brand';
import { NAV_ITEMS, type MainTab } from './navItems';
import { useNarrowLayout, useWideLayout } from './useLayout';

const shopHour = () => Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hour12: false }).slice(0, 2));
function greeting() {
  const hour = shopHour();
  return hour < 11 ? 'Chào buổi sáng' : hour < 14 ? 'Chào buổi trưa' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
}

/** Height of the floating header row, where the conversation that scrolls beneath it starts. */
export const HEADER_HEIGHT = 54;

export function TopBar({ tab, floating = false, onProfile, onTasks, onHistory, onNewChat, onNewProduct, hasTasks, unread = 0 }: {
  tab: MainTab;
  /** Buttons float on glass over the conversation. */
  floating?: boolean; onProfile: () => void; onTasks: () => void; onHistory: () => void; onNewChat: () => void; onNewProduct: () => void; hasTasks: boolean; unread?: number;
}) {
  const { ui, IOS, BRAND, isDark } = useTheme();
  const { t, today, count, language } = useI18n();
  const comma = isChinese(language) ? '，' : ', ';
  const wide = useWideLayout(), narrow = useNarrowLayout();
  const user = useAuth()?.user;
  const chat = tab === 'assistant';
  return <View pointerEvents="box-none" style={[ui.header, wide && { paddingHorizontal: 32, paddingTop: 18 }, floating && ui.headerFloating]}>
    <View pointerEvents="box-none" style={[ui.row, ui.grow, { gap: chat ? 6 : 11 }]}>
      {chat ? <Tap accessibilityRole="button" accessibilityLabel={t('Lịch sử trò chuyện')} onPress={onHistory} style={[ui.circleButton, floating ? ui.float : { marginLeft: -10 }]}>
        {floating ? <GlassSurface dark={isDark} radius={22} color={IOS.card} /> : null}
        <View style={ui.menuLines}><View style={ui.menuLine} /><View style={[ui.menuLine, { width: 13 }]} /></View></Tap> : tab === 'home' && !wide ? <BrandLogo size={50} /> : null}
      <View pointerEvents="none" style={ui.grow}>
        {tab === 'home' && !wide ? <>
          <Wordmark />
          <Text numberOfLines={1} style={ui.greeting}>{t(greeting())}{user && !narrow ? <>{comma}<Text style={{ color: IOS.label, fontWeight: '600' }}>{user.user.username}</Text></> : null}</Text>
        </> : floating ? null : chat && !wide ? <Wordmark size={21} /> : <>
          <Text accessibilityRole="header" numberOfLines={1} style={[ui.title, narrow && { fontSize: 26 }]}>{t(NAV_ITEMS.find(item => item.key === tab)!.label)}</Text>
          {tab === 'home' ? <Text style={ui.caption}>{t(greeting())}{user ? comma + user.user.username : ''} · {today()}</Text> : null}
        </>}
      </View>
    </View>
    <View style={ui.row}>
      {tab === 'products' ? <Tap accessibilityRole="button" accessibilityLabel={t('Đăng sản phẩm mới')} onPress={onNewProduct}
        style={[ui.circleButton, { backgroundColor: BRAND.orange }]}><SystemIcon name="add" size={25} color={BRAND.onOrange} /></Tap> : null}
      <View style={[ui.headerPill, floating && [ui.float, { padding: 0, backgroundColor: 'transparent' }]]}>
        {floating ? <GlassSurface dark={isDark} radius={22} color={IOS.card} /> : null}
        <Tap accessibilityRole="button" accessibilityLabel={chat ? t('Tạo cuộc trò chuyện mới') : unread ? t('Việc cần xử lý, {count} thông báo mới', { count: count(unread) }) : t('Việc cần xử lý')} onPress={chat ? onNewChat : onTasks} style={ui.circleButton}>
          <SystemIcon name={chat ? 'create-outline' : 'notifications-outline'} size={21} color={IOS.label} />
          {chat ? null : unread ? <View style={ui.notificationCount}><Text maxFontSizeMultiplier={1} style={ui.notificationCountText}>{unread > 99 ? '99+' : count(unread)}</Text></View>
            : hasTasks ? <View style={ui.notificationDot} /> : null}
        </Tap>
        {wide ? null : <Tap accessibilityRole="button" accessibilityLabel={t('Cài đặt shop và giao diện')} onPress={onProfile} style={ui.circleButton}><AccountAvatar /></Tap>}
      </View>
    </View>
  </View>;
}
