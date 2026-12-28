import { ReactNode, Ref } from 'react';
import { Text, View, type ViewInstance } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';

/** The size the logo is drawn at during launch. */
export const LOCKUP_SIZE = 224;
const TEXT = LOCKUP_SIZE * .17, OVERLAP = LOCKUP_SIZE * .035;
const HEIGHT = LOCKUP_SIZE - OVERLAP + TEXT * 1.25;

/** Logo above the product name. Other sizes scale this same block, because text
 * set at a smaller font size has different spacing and would jump when the
 * launch animation hands over to the sign-in screen. */
export function BrandLockup({ size = LOCKUP_SIZE, ref, wordmarkID, children }: {
  size?: number; ref?: Ref<ViewInstance>; wordmarkID?: string; children: ReactNode;
}) {
  const { IOS } = useTheme();
  const scale = size / LOCKUP_SIZE;
  return <View ref={ref} collapsable={false} style={{ width: size, height: HEIGHT * scale }}>
    <View style={{ width: LOCKUP_SIZE, height: HEIGHT, alignItems: 'center', transformOrigin: 'top left', transform: [{ scale }] }}>
      <View style={{ width: LOCKUP_SIZE, height: LOCKUP_SIZE }}>{children}</View>
      <Text testID={wordmarkID} numberOfLines={1} maxFontSizeMultiplier={1} style={{ marginTop: -OVERLAP, fontSize: TEXT, lineHeight: TEXT * 1.25,
        fontWeight: '700', letterSpacing: TEXT * -.035, color: IOS.label }}>SellerPilot</Text>
    </View>
  </View>;
}
