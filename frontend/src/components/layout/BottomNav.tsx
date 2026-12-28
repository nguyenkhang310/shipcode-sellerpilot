import { InterfaceIcon } from '../ui/InterfaceIcon';
import { LiquidLens, useLiquidMove, useReducedTransparency } from '../ui/LiquidGlass';
import * as Haptics from 'expo-haptics';
import { memo, ReactNode, useEffect, useRef } from 'react';
import { Animated, Image, Platform, Pressable, PressableProps, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { DockMask } from './DockMask';
import { DockMaterial } from './DockMaterial';
import { dockAppearance } from './dockAppearance';
import { ASSISTANT_BUTTON_SIZE, DOCK_BAR_TOP, DOCK_HEIGHT, dockBottomInset, dockPath } from './dockGeometry';
import { ASSISTANT_LOGO, NAV_ITEMS, type MainTab } from './navItems';
import { KEYBOARD_SPRING } from './useKeyboard';

export type { MainTab } from './navItems';

function TabFeedback({ children, raised = false, ...props }: PressableProps & { children: ReactNode; raised?: boolean }) {
  return <Pressable {...props}>
    {({ pressed }) => <View style={{ flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: raised ? 'flex-start' : 'center', gap: raised ? 0 : 3, opacity: pressed ? .72 : 1 }}>{children}</View>}
  </Pressable>;
}

export const BottomNav = memo(function BottomNav({ tab, onTab, hidden = false, reduceMotion = false }: {
  tab: MainTab; onTab: (tab: MainTab) => void;
  /** The keyboard is open. */
  hidden?: boolean; reduceMotion?: boolean;
}) {
  const { ui, isDark, BRAND } = useTheme();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const viewport = useWindowDimensions();
  // The dock has a known width constraint. Waiting for onLayout initially put
  // the raised logo at the left edge for a frame, also on keyboard dismissal.
  const width = Math.min(480, Math.max(0, Math.min(viewport.width, 600) - 24));
  const reduceTransparency = useReducedTransparency();
  const selected = NAV_ITEMS.findIndex(item => item.key === tab);
  const itemWidth = Math.max(0, (width - 10) / 5);
  const selection = useLiquidMove({ x: selected * itemWidth, width: itemWidth, radius: 24, shown: tab !== 'assistant', reduceMotion });
  const choose = (next: MainTab) => { if (tab !== next && Platform.OS === 'ios') void Haptics.selectionAsync().catch(() => {}); onTab(next); };
  const path = dockPath(width);
  const material = dockAppearance(isDark);
  const bottom = dockBottomInset(insets.bottom);
  const away = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const slide = Animated.spring(away, { toValue: Number(hidden), ...KEYBOARD_SPRING, restDisplacementThreshold: .002, restSpeedThreshold: .02, useNativeDriver: true, isInteraction: false });
    slide.start();
    return () => slide.stop();
  }, [hidden, away]);
  // On iOS the dock slides out under the rising keyboard. Elsewhere the window itself may shrink and lift the dock above the keyboard.
  if (hidden && Platform.OS !== 'ios') return null;
  return <Animated.View testID="bottom-dock" pointerEvents={hidden ? 'none' : 'box-none'} accessibilityElementsHidden={hidden}
    style={[ui.dockOuter, { width, height: DOCK_HEIGHT, bottom }, Platform.OS === 'ios' && { transform: [{ translateY: Animated.multiply(away, DOCK_HEIGHT + bottom + 12) }] }]}>
    {width > 0 ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, ui.dockShadow]}>
      <DockMask width={width} path={path}>
        <DockMaterial dark={isDark} opaque={reduceTransparency} />
        <Animated.View testID="dock-selection" pointerEvents="none" style={[ui.dockPill, { top: DOCK_BAR_TOP + 7, backgroundColor: isDark ? '#FF9B541F' : '#F078241A', borderColor: isDark ? '#FFB27D24' : '#E7A17433' }, selection.pill]} />
      </DockMask>
      <Svg width={width} height={DOCK_HEIGHT} style={StyleSheet.absoluteFill}>
        <Defs><LinearGradient id="dock-edge" x1={0} y1={0} x2={0.25} y2={1}><Stop offset={0} stopColor="#FFF" stopOpacity={isDark ? .52 : .95} /><Stop offset={0.55} stopColor="#FFF" stopOpacity={isDark ? .08 : .2} /><Stop offset={1} stopColor="#FFF" stopOpacity={isDark ? .2 : .65} /></LinearGradient></Defs>
        <Path testID="dock-contour" d={path} fill="none" stroke={material.edge} strokeWidth={1} />
        <Path d={path} fill="none" stroke="url(#dock-edge)" strokeWidth={.45} />
      </Svg>
    </View> : null}
      <LiquidLens testID="dock-lens" move={selection} dark={isDark} tint={isDark ? '#FF9B5426' : '#F0782420'} style={styles.lens} />
      <View style={[ui.dockInner, { marginTop: DOCK_BAR_TOP, height: DOCK_HEIGHT - DOCK_BAR_TOP }]}>
        {NAV_ITEMS.map(item => item.key === 'assistant' ? <View key={item.key} pointerEvents="none" style={{ flex: 1 }} /> : <TabFeedback key={item.key} accessibilityRole="tab" accessibilityLabel={t(item.label)} accessibilityState={{ selected: tab === item.key }} aria-selected={tab === item.key} onPress={() => choose(item.key)} style={ui.dockTab}><InterfaceIcon name={item.icon} size={23} color={tab === item.key ? BRAND.orangeInk : isDark ? '#C3C3CB' : '#585A64'} /><Text numberOfLines={1} maxFontSizeMultiplier={1.15} adjustsFontSizeToFit minimumFontScale={0.9} style={[ui.dockLabel, { width: itemWidth + 8, maxWidth: itemWidth + 8, flexShrink: 0, textAlign: 'center' }, tab === item.key && [ui.dockSelected, { color: BRAND.orangeInk }]]}>{t(item.label)}</Text></TabFeedback>)}
      </View>
      <TabFeedback raised accessibilityRole="tab" accessibilityLabel="SellerPilot" accessibilityHint={t('Trò chuyện với trợ lý bán hàng')} accessibilityState={{ selected: tab === 'assistant' }} aria-selected={tab === 'assistant'} onPress={() => choose('assistant')} style={[ui.aiNavItem, { left: Math.max(0, (width - ASSISTANT_BUTTON_SIZE) / 2) }]}>
        <View testID="assistant-dock-button" style={[ui.aiNavRing, tab === 'assistant' && ui.aiNavRingActive]}><Image source={ASSISTANT_LOGO} fadeDuration={0} resizeMode="contain" style={ui.aiNavLogo} /></View>
        <Text maxFontSizeMultiplier={1.15} style={[ui.dockLabel, { marginTop: 4 }, tab === 'assistant' && [ui.dockSelected, { color: BRAND.orangeInk }]]}>{t('Trợ lý')}</Text>
      </TabFeedback>
  </Animated.View>;
});

const styles = StyleSheet.create({
  lens: { position: 'absolute', left: 5, top: DOCK_BAR_TOP + 7, bottom: 7 },
});
