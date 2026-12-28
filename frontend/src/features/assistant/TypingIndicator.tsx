import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Platform, Text, View } from 'react-native';
import { ASSISTANT_LOGO } from '../../components/layout/navItems';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';

/** The assistant's own emblem. It closes the latest answer and breathes while the next one is prepared. */
export const AssistantMark = () => <Image source={ASSISTANT_LOGO} accessible={false} aria-hidden fadeDuration={0} resizeMode="cover" style={{ width: 28, height: 28, borderRadius: 14 }} />;

export function TypingIndicator({ active = true }: { active?: boolean }) {
  const { ui, IOS, desktop } = useTheme();
  const { t } = useI18n();
  const dots = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
  const breath = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (mounted) setReduceMotion(value); }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { mounted = false; listener.remove(); };
  }, []);
  useEffect(() => {
    if (reduceMotion || !active) { dots.forEach(dot => dot.setValue(0)); breath.setValue(0); return; }
    const animations = dots.map((dot, index) => Animated.loop(Animated.sequence([
      // Animated.delay uses a JS-driven interaction handle internally. Keep
      // pauses non-interactive too, so virtualized order rows can render.
      Animated.timing(dot, { toValue: 0, duration: 0, delay: index * 140, useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
      Animated.timing(dot, { toValue: 1, duration: 280, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
      Animated.timing(dot, { toValue: 0, duration: 280, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
      Animated.timing(dot, { toValue: 0, duration: 0, delay: 540 - index * 140, useNativeDriver: Platform.OS !== 'web', isInteraction: false }),
    ])));
    animations.push(Animated.loop(Animated.sequence([1, 0].map(toValue => Animated.timing(breath, {
      toValue, duration: 760, easing: Easing.inOut(Easing.sin), useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    })))));
    animations.forEach(animation => animation.start());
    return () => animations.forEach(animation => animation.stop());
  }, [dots, breath, reduceMotion, active]);
  return <View testID="typing-indicator" accessibilityLabel={t('SellerPilot đang soạn câu trả lời')} accessibilityLiveRegion="polite" style={desktop ? { marginTop: 26, marginBottom: 8 } : ui.assistantMark}>
    {desktop ? <View style={ui.assistantHead}><BrandLogo size={22} /><Text style={ui.assistantName}>SellerPilot</Text></View>
      : <Animated.View style={{ transform: [{ scale: breath.interpolate({ inputRange: [0, 1], outputRange: [1, .8] }) }, { rotate: breath.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-14deg'] }) }] }}><AssistantMark /></Animated.View>}
    <View style={{ height: 25, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {dots.map((dot, index) => <Animated.View key={index} testID={`typing-dot-${index}`} accessible={false} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: IOS.secondary, opacity: dot.interpolate({ inputRange: [0, 1], outputRange: [.35, 1] }), transform: [{ translateY: dot.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) }] }} />)}
    </View>
  </View>;
}
