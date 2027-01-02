import { Pressable, Text, View } from 'react-native';
import { BrandLogo } from '../components/ui/BrandLogo';
import { useTheme } from '../theme/ThemeProvider';
import { reopenDemo } from './demo';

/** Takes the place of the sign-in screen in the public demo, which has no passwords. */
export function DemoDoor({ error }: { error: string }) {
  const { IOS } = useTheme();
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 32, backgroundColor: IOS.bg }}>
    <BrandLogo size={76} />
    <Text style={{ color: IOS.label, fontSize: 17, lineHeight: 24, textAlign: 'center' }}>{error || 'This demo shop is closed.'}</Text>
    <Pressable accessibilityRole="button" onPress={reopenDemo} style={{ minHeight: 48, paddingHorizontal: 26, borderRadius: 24, justifyContent: 'center', backgroundColor: IOS.label }}>
      <Text style={{ color: IOS.bg, fontSize: 16, fontWeight: '600' }}>Open the demo shop</Text>
    </Pressable>
  </View>;
}
