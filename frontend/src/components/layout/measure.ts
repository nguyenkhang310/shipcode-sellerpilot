import type { ViewInstance } from 'react-native';

export type Box = { x: number; y: number; width: number; height: number };

/** Position in the window, or null while the view is missing or not laid out. */
export const boxOf = (node: Pick<ViewInstance, 'measureInWindow'> | null | undefined) => new Promise<Box | null>(resolve => {
  if (!node) resolve(null);
  else node.measureInWindow((x, y, width, height) => resolve(width > 0 ? { x, y, width, height } : null));
});
