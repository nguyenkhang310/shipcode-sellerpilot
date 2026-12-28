import { LanguageSwitch, useLanguage } from '../../app/Language';
import { SystemIcon } from '../ui/SystemIcon';
import { Image, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { BrandLogo } from '../ui/BrandLogo';
import { useTheme } from '../../theme/ThemeProvider';
import { MainTab } from './BottomNav';

const ACCOUNT_LOGO = require('../../../assets/hcm-ute-account-logo.png');

export function TopBar({ tab, onProfile, onTasks, onHistory, onNewChat, hasTasks }: {
  tab: MainTab; onProfile: () => void; onTasks: () => void; onHistory: () => void; onNewChat: () => void; hasTasks: boolean;
}) {
  const t = useLanguage();
  const compact = useWindowDimensions().width < 370;
  const { ui, IOS } = useTheme();
  return <View style={ui.header}>
    <View style={[ui.row, ui.grow]}>{tab === 'assistant' ? <Pressable accessibilityRole="button" accessibilityLabel={t('Lịch sử trò chuyện', 'Chat history')} onPress={onHistory} style={ui.circleButton}><SystemIcon name="menu-outline" size={25} color={IOS.label} /></Pressable> : compact ? null : <BrandLogo size={42} />}
      <View style={ui.grow}><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[ui.headerBrand, compact && { fontSize: 16 }]}>SellerPilot</Text></View>
    </View><View style={[ui.row, { gap: 3 }]}><LanguageSwitch /><Pressable accessibilityRole="button" accessibilityLabel={tab === 'assistant' ? t('Tạo cuộc trò chuyện mới', 'New chat') : t('Việc cần xử lý', 'Tasks')} onPress={tab === 'assistant' ? onNewChat : onTasks} style={ui.circleButton}><SystemIcon name={tab === 'assistant' ? 'create-outline' : 'notifications-outline'} size={21} color={IOS.label} />{tab === 'home' && hasTasks ? <View style={ui.notificationDot} /> : null}</Pressable><Pressable accessibilityRole="button" accessibilityLabel={t('Cài đặt shop và giao diện', 'Store and appearance')} onPress={onProfile} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}><View style={ui.avatar}><Image accessibilityLabel="Logo Trường Đại học Sư phạm Kỹ thuật Thành phố Hồ Chí Minh" source={ACCOUNT_LOGO} resizeMode="contain" fadeDuration={0} style={ui.avatarImage} /></View></Pressable></View>
  </View>;
}
