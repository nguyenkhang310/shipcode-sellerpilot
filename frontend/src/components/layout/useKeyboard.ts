import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, type KeyboardEvent, LayoutAnimation, Platform } from 'react-native';

type KeyboardState = {
  visible: boolean;
  /** iOS only: how much of the window lies behind the keyboard. */
  covered?: number;
  /** Web only: the part of the page left above the keyboard. Safari also slides the page up by `top`. */
  height?: number; top?: number;
};
const CLOSED: KeyboardState = { visible: false };
// Browser toolbars also change the viewport. A keyboard is always taller than they are.
const SMALLEST_KEYBOARD = 140;

/** The spring that moves the iOS keyboard. */
export const KEYBOARD_SPRING = { mass: 3, stiffness: 1000, damping: 500, overshootClamping: true };
// The same motion for layout: it stays within 5% of that spring and one frame ahead.
// React Native's own 'keyboard' type runs at constant speed on Fabric, so the chat box lagged behind.
const FOLLOW_KEYBOARD = { duration: 760, update: { type: LayoutAnimation.Types.spring, springDamping: 2 } };

export function useKeyboard(): KeyboardState {
  const [state, setState] = useState(CLOSED);
  useEffect(() => {
    if (Platform.OS === 'web') {
      const viewport = window.visualViewport;
      const sync = () => setState(previous => {
        if (!viewport || window.innerHeight - viewport.height * viewport.scale <= SMALLEST_KEYBOARD) return CLOSED;
        const height = Math.round(viewport.height), top = Math.round(viewport.offsetTop);
        return previous.height === height && previous.top === top ? previous : { visible: true, height, top };
      });
      sync();
      viewport?.addEventListener('resize', sync); viewport?.addEventListener('scroll', sync);
      return () => { viewport?.removeEventListener('resize', sync); viewport?.removeEventListener('scroll', sync); };
    }
    if (Platform.OS !== 'ios') {
      const show = Keyboard.addListener('keyboardDidShow', () => setState({ visible: true }));
      const hide = Keyboard.addListener('keyboardDidHide', () => setState(CLOSED));
      return () => { show.remove(); hide.remove(); };
    }
    let covered = 0;
    const move = (next: number, event: KeyboardEvent) => {
      if (next === covered) return;
      covered = next;
      // Every hook hears the event in the same task, so all layout changes land in this one animated commit.
      if (event.duration > 0) LayoutAnimation.configureNext(FOLLOW_KEYBOARD);
      setState(next ? { visible: true, covered: next } : CLOSED);
    };
    // screenY is 0 when Prefer Cross-Fade Transitions hides the real position.
    const show = Keyboard.addListener('keyboardWillShow', event => move(event.endCoordinates.screenY
      ? Math.max(0, Dimensions.get('window').height - event.endCoordinates.screenY) : event.endCoordinates.height, event));
    const hide = Keyboard.addListener('keyboardWillHide', event => move(0, event));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return state;
}
