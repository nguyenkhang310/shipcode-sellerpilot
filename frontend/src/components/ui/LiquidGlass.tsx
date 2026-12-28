import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { type ComponentProps, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

/** The system Liquid Glass of iOS 26 and later. */
export const hasNativeGlass = () => Platform.OS === 'ios' && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();

export function useReducedTransparency() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let active = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(value => { if (active) setReduced(value); }).catch(() => {});
    const listener = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduced);
    return () => { active = false; listener.remove(); };
  }, []);
  return reduced;
}

const NATIVE = Platform.OS !== 'web';
const spring = (value: Animated.Value, toValue: number, stiffness: number, damping: number) => Animated.spring(value, {
  toValue, stiffness, damping, mass: 1, useNativeDriver: NATIVE, isInteraction: false, restDisplacementThreshold: .3, restSpeedThreshold: 3,
});

type AnimatedStyle = ComponentProps<typeof Animated.View>['style'];
export type LiquidMove = {
  moving: boolean; radius: number;
  pill: AnimatedStyle; lens: AnimatedStyle;
  lift: Animated.Value;
};

/**
 * Moves a selection the way iOS does: the front edge leaves first, the back
 * edge follows, and a drop of clear glass lifts off the bar on the way.
 */
export function useLiquidMove({ x, width, radius, shown = true, reduceMotion }: {
  x: number; width: number; radius: number; shown?: boolean; reduceMotion: boolean;
}): LiquidMove {
  const left = useRef(new Animated.Value(x)).current;
  const right = useRef(new Animated.Value(x + width)).current;
  const lift = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(Number(shown))).current;
  const last = useRef({ x, width, shown });
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { x, width, shown };
    // A first layout or a new width puts the selection in place at once.
    if (before.width !== width || reduceMotion) {
      left.setValue(x); right.setValue(x + width); lift.setValue(0); opacity.setValue(Number(shown)); setMoving(false);
      return;
    }
    if (before.x === x && before.shown === shown) return;
    const forward = x > before.x;
    setMoving(true);
    const animation = Animated.parallel([
      spring(left, x, forward ? 250 : 430, forward ? 29 : 35),
      spring(right, x + width, forward ? 430 : 250, forward ? 35 : 29),
      Animated.sequence([
        Animated.timing(lift, { toValue: 1, duration: 110, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE, isInteraction: false }),
        spring(lift, 0, 230, 24),
      ]),
      Animated.timing(opacity, { toValue: Number(shown), duration: 170, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE, isInteraction: false }),
    ]);
    animation.start(({ finished }) => { if (finished) setMoving(false); });
    // The glass must leave even if the native driver never reports the end.
    const settled = setTimeout(() => setMoving(false), 900);
    return () => { clearTimeout(settled); animation.stop(); };
  }, [x, width, shown, reduceMotion, left, right, lift, opacity]);
  return useMemo(() => {
    const place = Animated.subtract(Animated.multiply(Animated.add(left, right), .5), width / 2);
    const stretch = Animated.divide(Animated.subtract(right, left), Math.max(1, width));
    const grown = (most: number) => lift.interpolate({ inputRange: [0, 1], outputRange: [1, most], extrapolate: 'clamp' });
    return {
      moving, radius, lift,
      pill: { width, borderRadius: radius, opacity: Animated.multiply(opacity, grown(.5)), transform: [{ translateX: place }, { scaleX: stretch }] },
      lens: { width, transform: [{ translateX: place }, { scaleX: Animated.multiply(stretch, grown(1.03)) }, { scaleY: grown(1.06) }] },
    };
  }, [left, right, lift, opacity, width, radius, moving]);
}

/** The drop of glass itself. Lay it under the labels, which stay sharp while it passes.
 * iOS can keep showing glass whose effect was cleared, so the view only exists while the selection moves. */
export function LiquidLens({ move, dark, tint, style, testID }: { move: LiquidMove; dark: boolean; tint?: string; style?: StyleProp<ViewStyle>; testID?: string }) {
  const solid = useReducedTransparency();
  if (solid || !move.moving) return null;
  if (hasNativeGlass()) return <Animated.View testID={testID} pointerEvents="none" style={[style, move.lens]}>
    <GlassView glassEffectStyle="clear" colorScheme={dark ? 'dark' : 'light'} style={[StyleSheet.absoluteFill, { borderRadius: move.radius, borderCurve: 'continuous' }]} />
  </Animated.View>;
  return <Animated.View testID={testID} pointerEvents="none" style={[style, move.lens, { opacity: move.lift }]}>
    <View style={[StyleSheet.absoluteFill, { borderRadius: move.radius, backgroundColor: tint ?? (dark ? '#FFFFFF14' : '#FFFFFF33') }]} />
  </Animated.View>;
}

/** A still piece of glass behind a button. Over a plain page glass has nothing to
 * bend and vanishes, so it keeps a tone of its own (`color`, as #RRGGBB) and a bright rim. */
export function GlassSurface({ dark, radius, color }: { dark: boolean; radius: number; color: string }) {
  const solid = useReducedTransparency();
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: solid ? color : color + 'D9' }, Platform.OS === 'web' && web.surface]}>
    {!solid && hasNativeGlass() ? <GlassView glassEffectStyle="regular" colorScheme={dark ? 'dark' : 'light'}
      style={[StyleSheet.absoluteFill, { borderRadius: radius, borderCurve: 'continuous' }]} /> : null}
    <View style={[StyleSheet.absoluteFill, { borderRadius: radius }, dark ? styles.rimDark : styles.rim]} />
  </View>;
}

const styles = StyleSheet.create({
  rim: { borderWidth: StyleSheet.hairlineWidth, borderColor: '#0000001F' },
  // Light falls from above, as on the system's own glass.
  rimDark: { borderWidth: StyleSheet.hairlineWidth, borderColor: '#FFFFFF2E', borderTopColor: '#FFFFFF57' },
});
const web = {
  surface: { backdropFilter: 'blur(18px) saturate(1.6)' } as object,
};
