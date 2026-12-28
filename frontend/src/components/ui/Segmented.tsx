import { StyleProp, Text, View, ViewStyle } from 'react-native';
import { useNarrowLayout } from '../layout/useLayout';
import { useTheme } from '../../theme/ThemeProvider';
import { Tap } from './Tap';

/** Pill switch for a small set of mutually exclusive choices. */
export function Segmented<Value extends string>({ label, options, value, onChange, disabled = false, role = 'radio', style }: {
  label: string; options: ReadonlyArray<readonly [Value, string]>; value: Value; onChange: (value: Value) => void;
  disabled?: boolean; role?: 'radio' | 'tab'; style?: StyleProp<ViewStyle>;
}) {
  const { ui } = useTheme();
  const narrow = useNarrowLayout();
  return <View accessibilityRole={role === 'tab' ? 'tablist' : 'radiogroup'} accessibilityLabel={label} style={[ui.segment, style]}>
    {options.map(([option, title]) => {
      const selected = option === value;
      return <Tap key={option} accessibilityRole={role} accessibilityLabel={title} disabled={disabled}
        aria-checked={role === 'radio' ? selected : undefined} aria-selected={role === 'tab' ? selected : undefined}
        accessibilityState={{ ...(role === 'tab' ? { selected } : { checked: selected }), disabled }}
        onPress={() => onChange(option)} style={[ui.segmentItem, selected && ui.segmentSelected, disabled && !selected && { opacity: .5 }]}>
        <Text numberOfLines={1} style={[ui.segmentText, narrow && { fontSize: 13 }, selected && ui.segmentTextSelected]}>{title}</Text>
      </Tap>;
    })}
  </View>;
}
