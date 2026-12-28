import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

type KeyboardState = {
  visible: boolean;
  /** Web only: the part of the page left above the keyboard. Safari also slides the page up by `top`. */
  height?: number; top?: number;
};
const CLOSED: KeyboardState = { visible: false };
// Browser toolbars also change the viewport. A keyboard is always taller than they are.
const SMALLEST_KEYBOARD = 140;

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
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setState({ visible: true }));
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setState(CLOSED));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return state;
}
