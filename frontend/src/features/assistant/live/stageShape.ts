import type { LightShape } from './LiveLight';

/** Smallest top inset of an iPhone with a Dynamic Island. Phones with a notch report 44 to 50. */
const ISLAND_INSET = 54;
const NOTCH_INSET = 44;
export type ScreenTop = 'island' | 'notch' | 'plain';

export function screenTop(os: string, inset: number): ScreenTop {
  return os !== 'ios' || inset < NOTCH_INSET ? 'plain' : inset < ISLAND_INSET ? 'notch' : 'island';
}

/** Where the glass starts, listens and thinks. The light must never sit behind the camera. */
export function stageShapes(top: ScreenTop, inset: number, windowWidth: number): Record<'hidden' | 'orb' | 'thinking', LightShape> {
  // On narrow phones the glass stays between the header buttons.
  const width = Math.round(Math.min(164, Math.max(100, windowWidth - 234)));
  const height = Math.round(width * .78);
  const centred = { lightX: 0, lightY: 0 };
  if (top === 'island') return {
    // Same size as the island, so the glass seems to grow out of it.
    hidden: { ...centred, top: 12, width: 124, height: 36, round: 0, opacity: 1 },
    orb: { ...centred, lightY: -height * .13, top: 9, width, height, round: 1, opacity: 1 },
    // Wide enough for the dots to stay clear of the island.
    thinking: { lightX: -88, lightY: 0, top: 8, width: 236, height: 52, round: 0, opacity: 1 },
  };
  const below = inset + (top === 'notch' ? 2 : 8);
  return {
    hidden: top === 'notch'
      ? { ...centred, top: 0, width: 118, height: 28, round: 0, opacity: 1 }
      : { ...centred, top: -76, width: 96, height: 36, round: 0, opacity: 1 },
    orb: { ...centred, top: below, width, height, round: 1, opacity: 1 },
    thinking: { ...centred, top: below, width: Math.min(112, width), height: 46, round: 0, opacity: 1 },
  };
}
