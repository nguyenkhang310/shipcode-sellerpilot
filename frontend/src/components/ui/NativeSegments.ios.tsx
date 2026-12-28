import SegmentedControl, { type SegmentedControlProps } from '@react-native-segmented-control/segmented-control';
import type { ComponentType } from 'react';
import { hasNativeGlass } from './LiquidGlass';
import type { NativeSegmentsProps } from './NativeSegments';

// The package's class type predates React 19.
const SystemSwitch = SegmentedControl as unknown as ComponentType<SegmentedControlProps>;

export const hasNativeSegments = hasNativeGlass;

/** The system's own switch. From iOS 26 its selection is a drop of Liquid Glass that slides and can be dragged. */
export function NativeSegments({ label, titles, index, onChange, disabled, dark, style }: NativeSegmentsProps) {
  return <SystemSwitch accessibilityLabel={label} values={titles} selectedIndex={index} enabled={!disabled} appearance={dark ? 'dark' : 'light'}
    onChange={event => onChange(event.nativeEvent.selectedSegmentIndex)} fontStyle={{ fontSize: 14 }} activeFontStyle={{ fontSize: 14 }}
    style={[{ height: 44 }, style]} />;
}
