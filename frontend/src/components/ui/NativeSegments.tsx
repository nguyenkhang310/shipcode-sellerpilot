import type { StyleProp, ViewStyle } from 'react-native';

export type NativeSegmentsProps = {
  label: string; titles: string[]; index: number; onChange: (index: number) => void;
  disabled: boolean; dark: boolean; style?: StyleProp<ViewStyle>;
};

// Metro picks the iOS implementation on iPhone. Elsewhere the app draws its own switch.
export const hasNativeSegments = () => false;
export function NativeSegments(_: NativeSegmentsProps) { return null; }
