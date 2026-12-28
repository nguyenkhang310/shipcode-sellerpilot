import { forwardRef, RefObject, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View, type ViewInstance } from 'react-native';
import Svg, { Path, type PathProps } from 'react-native-svg';
import { boxOf } from '../../components/layout/measure';
import { useReducedMotion } from '../../components/layout/useReducedMotion';
import { SHIPCODE_INTRO } from '../../components/ui/brandAssets';
import { useTheme } from '../../theme/ThemeProvider';
import { BrandLockup, LOCKUP_SIZE } from './BrandLockup';
import { SHIPCODE_TRACES, SHIPCODE_VIEWBOX } from './shipcodeTraces';

// Animated adds a native layout flag. SVG paths on the web must receive SVG
// props only; forwarding collapsable=false makes React log an error per path.
const TracePath = Platform.OS === 'web'
  ? forwardRef<Path, PathProps & { collapsable?: boolean }>(function WebTracePath({ collapsable: _collapsable, ...props }, ref) {
    return <Path {...props} ref={ref} />;
  })
  : Path;
const DrawPath = Animated.createAnimatedComponent(TracePath);
const native = Platform.OS !== 'web';
const STROKE = Easing.bezier(.35, .1, .2, 1);
// Leaves gently and arrives slowly, with no burst of speed in between.
const LANDING = Easing.bezier(.45, .05, .2, 1);
const REVEAL_MS = 420;

type Flight = { x: number; y: number; scale: number };

/** One launch: draw the logo, let its colour in, then set it down on the
 * sign-in screen. `landing` also brings in the form, so both move as one.
 * A restored session has no sign-in logo and simply fades. */
export function BrandIntro({ ready, target, landing, onDepart, onComplete }: {
  ready: boolean; target: RefObject<ViewInstance | null>; landing: Animated.Value;
  /** Pixels the bottom of the logo travels up, so the form below can keep its distance. */
  onDepart: (distance: number) => void; onComplete: () => void;
}) {
  const { IOS, BRAND } = useTheme();
  const reduced = useReducedMotion();
  const drawing = useRef(new Animated.Value(0)).current;
  const reveal = useRef(new Animated.Value(0)).current;
  const lockup = useRef<ViewInstance>(null);
  const [drawn, setDrawn] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [settled, setSettled] = useState(false);
  const [flight, setFlight] = useState<Flight | 'fade' | null>(null);
  const callbacks = useRef({ onDepart, onComplete });
  callbacks.current = { onDepart, onComplete };

  useEffect(() => {
    if (reduced) { drawing.setValue(1); setDrawn(true); return; }
    // Only the outlines use JS-driven SVG updates. The colour reveal and the
    // landing run on the native compositor.
    const animation = Animated.timing(drawing, { toValue: 1, duration: 1500, easing: Easing.linear, useNativeDriver: false, isInteraction: false });
    animation.start(({ finished }) => { if (finished) setDrawn(true); });
    return () => animation.stop();
  }, [drawing, reduced]);
  useEffect(() => {
    if (!drawn || !imageReady) return;
    const animation = Animated.timing(reveal, { toValue: 1, duration: reduced ? 0 : REVEAL_MS,
      easing: Easing.inOut(Easing.quad), useNativeDriver: native, isInteraction: false });
    animation.start();
    // The logo lifts off while the last of its colour settles, without a pause.
    const timer = setTimeout(() => setSettled(true), reduced ? 0 : REVEAL_MS * .75);
    return () => { animation.stop(); clearTimeout(timer); };
  }, [drawn, imageReady, reduced, reveal]);
  useEffect(() => {
    if (!ready || !settled || flight) return;
    if (reduced) { callbacks.current.onComplete(); return; }
    let alive = true;
    void Promise.all([boxOf(lockup.current), boxOf(target.current)]).then(([from, to]) => {
      if (!alive) return;
      if (from && to) callbacks.current.onDepart(from.y + from.height - to.y - to.height);
      setFlight(from && to ? { scale: to.width / from.width,
        x: to.x + to.width / 2 - from.x - from.width / 2, y: to.y + to.height / 2 - from.y - from.height / 2 } : 'fade');
    });
    return () => { alive = false; };
  }, [ready, settled, reduced, target, flight]);
  useEffect(() => {
    // Start only once the destination is part of the rendered transform.
    if (!flight) return;
    const animation = Animated.timing(landing, { toValue: 1, duration: flight === 'fade' ? 300 : 920,
      easing: LANDING, useNativeDriver: native, isInteraction: false });
    animation.start(({ finished }) => { if (finished) callbacks.current.onComplete(); });
    return () => animation.stop();
  }, [flight, landing]);

  const path = flight && flight !== 'fade' ? flight : null;
  const fade = path ? 1 : landing.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const land = (value: number, start = 0) => landing.interpolate({ inputRange: [0, 1], outputRange: [start, value] });
  return <View testID="auth-brand-intro" pointerEvents="auto" accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants" aria-hidden style={StyleSheet.absoluteFill}>
    {path ? null : <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: IOS.bg, opacity: fade }]} />}
    <Animated.View style={[styles.stage, { opacity: fade,
      transform: [{ translateX: land(path?.x ?? 0) }, { translateY: land(path?.y ?? 0) }, { scale: land(path?.scale ?? 1, 1) }] }]}>
      <BrandLockup ref={lockup} wordmarkID="intro-wordmark">
        <Animated.View style={[StyleSheet.absoluteFill, {
          opacity: imageFailed ? 1 : reveal.interpolate({ inputRange: [0, .35, 1], outputRange: [1, 1, 0] }),
        }]}>
          <Svg testID="logo-drawing" width="100%" height="100%" viewBox={SHIPCODE_VIEWBOX}>
            {SHIPCODE_TRACES.map((trace, index) => <DrawPath key={index} testID={'logo-outline-' + trace.part + '-' + index} d={trace.d} fill="none"
              stroke={trace.part === 'ship' ? IOS.label : BRAND.orange} strokeWidth={trace.weight === 'letter' ? 8.5 : 6}
              strokeLinecap="butt" strokeLinejoin="round" strokeDasharray={[trace.length, trace.length]}
              strokeDashoffset={drawing.interpolate({ inputRange: [trace.from, trace.to], outputRange: [trace.length, 0],
                extrapolate: 'clamp', easing: STROKE })} />)}
          </Svg>
        </Animated.View>
        <Animated.Image testID="logo-colour" source={SHIPCODE_INTRO} resizeMode="contain" fadeDuration={0}
          onLoad={() => setImageReady(true)} onError={() => { setImageFailed(true); setImageReady(true); }}
          style={[styles.logo, { opacity: reveal }]} />
      </BrandLockup>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  stage: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center',
    ...Platform.select({ web: { willChange: 'transform' } as object, default: {} }) },
  // Image's intrinsic dimensions must not escape the tracing stage on web.
  logo: { position: 'absolute', left: 0, top: 0, width: LOCKUP_SIZE, height: LOCKUP_SIZE },
});
