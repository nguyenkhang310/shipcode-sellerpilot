import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeProvider';

/** Softens the edge where scrolling content passes under a fixed bar. Sits just outside its parent. */
export function EdgeFade({ edge, size = 22 }: { edge: 'top' | 'bottom'; size?: number }) {
  const { IOS } = useTheme();
  const id = 'fade' + useId().replace(/[^\w]/g, '');
  // `top` is the fade above a bottom bar: clear first, then the page colour.
  const [start, end] = edge === 'top' ? [0, 1] : [1, 0];
  return <View pointerEvents="none" accessible={false} aria-hidden style={[s.fade, { height: size }, edge === 'top' ? { top: -size } : { bottom: -size }]}>
    <Svg width="100%" height="100%">
      <Defs><LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <Stop offset={0} stopColor={IOS.bg} stopOpacity={start} /><Stop offset={1} stopColor={IOS.bg} stopOpacity={end} />
      </LinearGradient></Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  </View>;
}
/** Lets messages scroll away under the floating header buttons. Solid behind the status bar, clear at the bottom. */
export function HeaderFade({ height, solid }: { height: number; solid: number }) {
  const { IOS } = useTheme();
  const id = 'header' + useId().replace(/[^\w]/g, '');
  return <View testID="chat-header-fade" pointerEvents="none" accessible={false} aria-hidden style={[s.fade, { top: 0, height, zIndex: 1 }]}>
    <Svg width="100%" height="100%">
      <Defs><LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <Stop offset={0} stopColor={IOS.bg} stopOpacity={1} /><Stop offset={Math.min(.9, solid / height)} stopColor={IOS.bg} stopOpacity={.94} />
        <Stop offset={(1 + Math.min(.9, solid / height)) / 2} stopColor={IOS.bg} stopOpacity={.6} /><Stop offset={1} stopColor={IOS.bg} stopOpacity={0} />
      </LinearGradient></Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  </View>;
}
const s = StyleSheet.create({ fade: { position: 'absolute', left: 0, right: 0 } });
