import { createContext, ReactNode, useContext, useMemo } from 'react';
import { BRAND, DARK_BRAND, DARK_IOS, DARK_PAPER, LIGHT_IOS, LIGHT_PAPER } from './tokens';
import { createMobileStyles } from './mobileStyles';
import { createExtensionStyles } from './extensionStyles';

function buildTheme(darkMode: boolean, desktop: boolean, paper = false) {
  const IOS = paper ? darkMode ? DARK_PAPER : LIGHT_PAPER : darkMode ? DARK_IOS : LIGHT_IOS;
  const brand = darkMode ? DARK_BRAND : BRAND;
  const mobile = createMobileStyles(IOS, darkMode, brand);
  return { IOS, BRAND: brand, isDark: darkMode, desktop, ui: desktop ? createExtensionStyles(mobile, IOS) : mobile };
}

const ThemeContext = createContext<ReturnType<typeof buildTheme> | null>(null);

export function ThemeProvider({ darkMode, desktop = false, children }: { darkMode: boolean; desktop?: boolean; children: ReactNode }) {
  const theme = useMemo(() => buildTheme(darkMode, desktop), [darkMode, desktop]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

/** The conversation's own page. The browser side panel keeps the shared colours. */
export function usePaperTheme(on = true) {
  const theme = useTheme();
  return useMemo(() => on && !theme.desktop ? buildTheme(theme.isDark, false, true) : theme, [on, theme]);
}

export function PaperTheme({ on = true, children }: { on?: boolean; children: ReactNode }) {
  return <ThemeContext.Provider value={usePaperTheme(on)}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useTheme requires ThemeProvider');
  return theme;
}
