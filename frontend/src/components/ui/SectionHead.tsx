import { Ionicons } from '@expo/vector-icons';
import { StyleProp, Text, View, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { Tap } from './Tap';

export function SectionHead({ title, action, onPress, style }: { title: string; action?: string; onPress?: () => void; style?: StyleProp<ViewStyle> }) {
  const { ui, BRAND } = useTheme();
  return <View style={[ui.sectionHead, style]}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>{title}</Text>
    {action ? <Tap accessibilityRole="button" onPress={onPress} style={ui.link}>
      <Text style={ui.linkText}>{action}</Text><Ionicons name="chevron-forward" size={15} color={BRAND.orangeInk} />
    </Tap> : null}
  </View>;
}
