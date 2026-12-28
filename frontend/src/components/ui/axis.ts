import { Platform } from 'react-native';

// SVG text does not inherit the page font on web.
export const axisFont = Platform.select({ ios: 'Helvetica Neue', android: 'sans-serif', default: 'system-ui, sans-serif' });

/** Room for the longest axis label at 11px. Chinese units such as 万 are as wide as they are tall. */
export function axisGutter(labels: string[]) {
  const width = (label: string) => [...label].reduce((sum, letter) => sum + (letter > '\u2E7F' ? 11.5 : 6.5), 0);
  return Math.max(24, ...labels.map(label => width(label) + 9));
}
