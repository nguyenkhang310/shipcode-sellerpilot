import { Text, View } from 'react-native';
import { useLiveStageOpen } from '../../features/assistant/live/stage';
import { useAuth } from '../../features/auth/AuthProvider';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { BrandLogo } from '../ui/BrandLogo';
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

export function TopBar({ tab, onProfile, onTasks, onHistory, onNewChat, onNewProduct, hasTasks, unread = 0 }: {
  tab: MainTab; onProfile: () => void; onTasks: () => void; onHistory: () => void; onNewChat: () => void; onNewProduct: () => void; hasTasks: boolean; unread?: number;
}) {
  const { ui, IOS, BRAND } = useTheme();
  const { t, today, count, language } = useI18n();
  const comma = language === 'zh' ? '，' : ', ';
  const wide = useWideLayout(), narrow = useNarrowLayout();
  const user = useAuth()?.user;
  const chat = tab === 'assistant';
  // The Live light hangs over the middle of the narrow header.
  const covered = useLiveStageOpen() && !wide;
  return <View style={[ui.header, wide && { paddingHorizontal: 32, paddingTop: 18 }]}>
    <View style={[ui.row, ui.grow, { gap: chat ? 6 : 11 }]}>
      {chat ? <Tap accessibilityRole="button" accessibilityLabel={t('Lịch sử trò chuyện')} onPress={onHistory} style={[ui.circleButton, { marginLeft: -10 }]}>
        <SystemIcon name="menu-outline" size={25} color={IOS.label} /></Tap> : tab === 'home' && !wide ? <BrandLogo size={50} /> : null}
      <View style={ui.grow}>
        {tab === 'home' && !wide ? <>
          <Wordmark />
          <Text numberOfLines={1} style={ui.greeting}>{t(greeting())}{user && !narrow ? <>{comma}<Text style={{ color: IOS.label, fontWeight: '600' }}>{user.user.username}</Text></> : null}</Text>
        </> : chat && !wide ? covered ? null : <Wordmark size={21} /> : <>
          <Text accessibilityRole="header" numberOfLines={1} style={[ui.title, narrow && { fontSize: 26 }]}>{t(NAV_ITEMS.find(item => item.key === tab)!.label)}</Text>
          {tab === 'home' ? <Text style={ui.caption}>{t(greeting())}{user ? comma + user.user.username : ''} · {today()}</Text> : null}
        </>}
      </View>
    </View>
    <View style={ui.row}>
      {tab === 'products' ? <Tap accessibilityRole="button" accessibilityLabel={t('Đăng sản phẩm mới')} onPress={onNewProduct}
        style={[ui.circleButton, { backgroundColor: BRAND.orange }]}><SystemIcon name="add" size={25} color={BRAND.onOrange} /></Tap> : null}
      <View style={ui.headerPill}>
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
