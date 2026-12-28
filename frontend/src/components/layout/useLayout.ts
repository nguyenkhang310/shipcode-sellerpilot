import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dockContentInset } from './dockGeometry';

/** From this width the web app replaces the floating dock with a sidebar. */
export const WIDE_LAYOUT = 960;
export const useWideLayout = () => useWindowDimensions().width >= WIDE_LAYOUT && Platform.OS === 'web';

/** The smallest phones, where 32px titles and 15px button labels stop fitting. */
export const useNarrowLayout = () => useWindowDimensions().width < 360;

/** Bottom padding that keeps the last action clear of the dock, or of the window edge beside the sidebar. */
export function useBottomInset() {
  const wide = useWideLayout();
  const { bottom } = useSafeAreaInsets();
  return wide ? 32 : dockContentInset(bottom);
}
