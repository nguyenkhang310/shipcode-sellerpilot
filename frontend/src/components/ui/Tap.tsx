import { Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';

/** One press response for every surface in the app. */
export function Tap({ style, ...props }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  return <Pressable {...props} style={({ pressed }) => [style, pressed && { opacity: .7, transform: [{ scale: .985 }] }]} />;
}
