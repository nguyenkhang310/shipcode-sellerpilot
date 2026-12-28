import { Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';

/** One press response for every surface in the app. The web build only announces aria-* states, so they are passed on here. */
export function Tap({ style, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const { checked, expanded, busy } = props.accessibilityState ?? {};
  return <Pressable aria-checked={checked} aria-expanded={expanded} aria-busy={busy} {...props} style={({ pressed }) => [style, pressed && { opacity: .7, transform: [{ scale: .985 }] }]} />;
}
