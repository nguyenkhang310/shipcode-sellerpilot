import { RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  FocusEvent, Keyboard, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, Platform, ScrollViewInstance, TextInput, ViewInstance,
} from 'react-native';
import { boxOf } from './measure';

/** Room above a field for its label, and below it for the keyboard's edge. */
const ABOVE = 34, BELOW = 14;
type Measurable = Pick<ViewInstance, 'measureInWindow'>;

// React Native for Web has no currentlyFocusedInput; its event carries the element itself.
const focusedInput = (event: FocusEvent): Measurable | null => Platform.OS === 'web'
  ? event.currentTarget as unknown as Measurable : TextInput.State.currentlyFocusedInput() ?? null;

/** Scrolls a form just far enough to keep the focused field above the keyboard.
 * `last` is what should stay visible under the field when there is room, such as a submit button. */
export function useFormScroll(last?: RefObject<ViewInstance | null>) {
  const ref = useRef<ScrollViewInstance>(null);
  const offset = useRef(0), frame = useRef<number | null>(null);
  const field = useRef<Measurable | null>(null);
  const [height, setHeight] = useState(0);
  const reveal = useCallback(() => {
    if (!field.current) return;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    // Measure after the layout that made room for the keyboard.
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const target = field.current;
      void Promise.all([boxOf(ref.current?.getNativeScrollRef()), boxOf(target), boxOf(last?.current)]).then(([view, input, end]) => {
        if (!view || !input || target !== field.current) return;
        const above = input.y - ABOVE - view.y;
        const below = Math.max(input.y + input.height, end ? end.y + end.height : 0) + BELOW - view.y - view.height;
        // The start of the field wins when both ends do not fit.
        const move = below > 0 ? Math.min(below, above) : Math.min(above, 0);
        if (Math.abs(move) > 1) ref.current?.scrollTo({ y: Math.max(0, offset.current + move), animated: true });
      });
    });
  }, [last]);
  useEffect(() => {
    const listener = Keyboard.addListener('keyboardDidShow', reveal);
    return () => { listener.remove(); if (frame.current !== null) cancelAnimationFrame(frame.current); };
  }, [reveal]);
  return {
    /** Height of the visible part of the form. */
    height,
    /** Forgets the field, before the form is replaced by another step. */
    release: () => { field.current = null; },
    field: {
      onFocus: (event: FocusEvent) => { field.current = focusedInput(event); reveal(); },
      onBlur: () => { field.current = null; },
    },
    scroll: {
      ref, scrollEventThrottle: 16,
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = event.nativeEvent.contentOffset.y; },
      // The visible area shrinks as the keyboard opens, on every platform.
      onLayout: (event: LayoutChangeEvent) => { setHeight(Math.round(event.nativeEvent.layout.height)); reveal(); },
    },
  };
}
