import { useState } from 'react';
import { Animated, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { useNarrowLayout } from '../layout/useLayout';
import { useReducedMotion } from '../layout/useReducedMotion';
import { useTheme } from '../../theme/ThemeProvider';
import { LiquidLens, useLiquidMove } from './LiquidGlass';
import { hasNativeSegments, NativeSegments } from './NativeSegments';
import { Tap } from './Tap';

const PADDING = 4;

type SegmentedProps<Value extends string> = {
  /** The third text replaces the second one on the narrowest phones. */
  label: string; options: ReadonlyArray<readonly [Value, string, string?]>; value: Value; onChange: (value: Value) => void;
  disabled?: boolean; role?: 'radio' | 'tab'; style?: StyleProp<ViewStyle>;
};

/** Switch for a small set of mutually exclusive choices: the system's own on iOS 26 and later, drawn here elsewhere. */
export function Segmented<Value extends string>(props: SegmentedProps<Value>) {
  const { isDark } = useTheme();
  const narrow = useNarrowLayout();
  const { label, options, value, onChange, disabled = false, style } = props;
  if (!hasNativeSegments()) return <DrawnSegments {...props} />;
  return <NativeSegments label={label} titles={options.map(([, title, brief]) => narrow && brief || title)} index={options.findIndex(([option]) => option === value)}
    onChange={index => { const next = options[index]; if (next && next[0] !== value) onChange(next[0]); }} disabled={disabled} dark={isDark} style={style} />;
}

function DrawnSegments<Value extends string>({ label, options, value, onChange, disabled = false, role = 'radio', style }: SegmentedProps<Value>) {
  const { ui, isDark } = useTheme();
  const narrow = useNarrowLayout();
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const itemWidth = Math.max(0, (width - PADDING * 2) / options.length);
  const index = options.findIndex(([option]) => option === value);
  const move = useLiquidMove({ x: Math.max(0, index) * itemWidth, width: itemWidth, radius: 19, shown: index >= 0, reduceMotion });
  return <View accessibilityRole={role === 'tab' ? 'tablist' : 'radiogroup'} accessibilityLabel={label} onLayout={event => setWidth(event.nativeEvent.layout.width)} style={[ui.segment, style]}>
    {width ? <Animated.View pointerEvents="none" style={[styles.place, ui.segmentSelected, move.pill]} /> : null}
    {width ? <LiquidLens move={move} dark={isDark} style={styles.place} /> : null}
    {options.map(([option, title, brief]) => {
      const selected = option === value;
      return <Tap key={option} accessibilityRole={role} accessibilityLabel={title} disabled={disabled}
        aria-checked={role === 'radio' ? selected : undefined} aria-selected={role === 'tab' ? selected : undefined}
        accessibilityState={{ ...(role === 'tab' ? { selected } : { checked: selected }), disabled }}
        onPress={() => onChange(option)} style={[ui.segmentItem, selected && !width && ui.segmentSelected, disabled && !selected && { opacity: .5 }]}>
        <Text numberOfLines={1} style={[ui.segmentText, narrow && { fontSize: 13 }, selected && ui.segmentTextSelected]}>{narrow && brief || title}</Text>
      </Tap>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: PADDING, top: PADDING, bottom: PADDING },
});
