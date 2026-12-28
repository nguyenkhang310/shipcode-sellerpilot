import { ReactNode } from 'react';
import { KeyboardAvoidingView, StyleProp, ViewStyle } from 'react-native';
import { useKeyboard } from './useKeyboard';

/** A full-height area that ends where the keyboard begins. Modals need their own,
 * because they render outside the app root. Android draws edge to edge, so its
 * window no longer shrinks by itself and needs the same padding as iOS. */
export function KeyboardFrame({ style, testID, children }: { style?: StyleProp<ViewStyle>; testID?: string; children: ReactNode }) {
  const { height, top } = useKeyboard();
  return <KeyboardAvoidingView testID={testID} behavior="padding"
    style={[style, height !== undefined && { maxHeight: height, marginTop: top }]}>{children}</KeyboardAvoidingView>;
}
