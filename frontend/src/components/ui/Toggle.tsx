import { Platform, Switch, type SwitchProps } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';

// The web switch takes its own colour for the "on" thumb and falls back to teal.
const THUMB: object = Platform.OS === 'web' ? { activeThumbColor: '#fff' } : {};

/** On/off switch in the app's colours. */
export function Toggle(props: Pick<SwitchProps, 'accessibilityLabel' | 'value' | 'disabled' | 'onValueChange'>) {
  const { IOS, BRAND } = useTheme();
  return <Switch {...props} {...THUMB} trackColor={{ true: BRAND.orange, false: IOS.fill }} />;
}
