import { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, StyleProp, View, ViewStyle } from 'react-native';
import { useKeyboard } from './useKeyboard';

/** A full-height area that ends where the keyboard begins. Modals need their own,
 * because they render outside the app root. Android draws edge to edge, so its
 * window no longer shrinks by itself and needs the same padding as iOS. */
export function KeyboardFrame({ style, testID, children }: { style?: StyleProp<ViewStyle>; testID?: string; children: ReactNode }) {
  const { covered = 0, height, top } = useKeyboard();
  if (Platform.OS === 'ios') return <View testID={testID} style={[style, { paddingBottom: covered }]}>{children}</View>;
  return <KeyboardAvoidingView testID={testID} behavior="padding"
    style={[style, height !== undefined && { maxHeight: height, marginTop: top }]}>{children}</KeyboardAvoidingView>;
}
