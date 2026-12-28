import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ShopNotification } from '../../api/types';
import { useWideLayout } from '../../components/layout/useLayout';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { NOTIFICATION_ICONS, notificationText } from './content';

const VISIBLE_MS = 6000;

/** News while the app is open. It covers the header, never what the seller is typing. */
export function NotificationBanner({ item, reduceMotion, onOpen, onClose }: { item: ShopNotification; reduceMotion: boolean; onOpen: () => void; onClose: () => void }) {
  const { ui, IOS, BRAND } = useTheme();
  const i18n = useI18n();
  const top = useSafeAreaInsets().top, wide = useWideLayout();
  const shown = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const entrance = reduceMotion ? null : Animated.spring(shown, { toValue: 1, useNativeDriver: true, speed: 16, bounciness: 4 });
    entrance?.start();
    const timer = setTimeout(() => close.current(), VISIBLE_MS);
    return () => { entrance?.stop(); clearTimeout(timer); };
  }, [item.id, reduceMotion, shown]);
  const { title, body } = notificationText(item, i18n);
  return <Animated.View testID="notification-banner" accessibilityLiveRegion="polite" style={[s.place, wide ? s.corner : { top: top + 8 },
    { backgroundColor: IOS.raised, borderColor: IOS.separator, opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }) }] }]}>
    <Tap accessibilityRole="button" accessibilityLabel={title + '. ' + body} onPress={onOpen} style={s.content}>
      <View style={[ui.iconTile, { backgroundColor: BRAND.orangeSoft }]}><Ionicons name={NOTIFICATION_ICONS[item.kind]} size={20} color={BRAND.orangeInk} /></View>
      <View style={ui.grow}><Text numberOfLines={1} style={ui.productName}>{title}</Text>{body ? <Text numberOfLines={1} style={ui.caption}>{body}</Text> : null}</View>
    </Tap>
    <Tap accessibilityRole="button" accessibilityLabel={i18n.t('Đóng thông báo')} onPress={onClose} style={ui.circleButton}><Ionicons name="close" size={19} color={IOS.secondary} /></Tap>
  </Animated.View>;
}

const s = StyleSheet.create({
  place: { position: 'absolute', left: 12, right: 12, zIndex: 110, flexDirection: 'row', alignItems: 'center', paddingRight: 6, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000', shadowOpacity: .16, shadowRadius: 22, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  corner: { top: 20, left: 'auto', right: 28, width: 380 },
  content: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingLeft: 14 },
});
