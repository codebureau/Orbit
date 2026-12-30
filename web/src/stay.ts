import { useLayoutEffect, useRef } from 'react';
import { ignoreSecondTap } from './taps.ts';

/**
 * Call the answer with a button just used to open or close something. What closes above it would
 * otherwise carry it away from the finger. It moves only as far as it must for what opened to be seen.
 */
export function useStay(): (button: HTMLElement) => void {
  const used = useRef<{ button: HTMLElement; top: number }>(undefined);
  useLayoutEffect(() => {
    if (!used.current) return;
    const { button, top } = used.current;
    used.current = undefined;
    if (!button.isConnected) return;
    const scrolls = button.closest('dialog') ?? document.documentElement;
    const back = () => {
      const moved = button.getBoundingClientRect().top - top;
      scrolls.scrollBy({ top: moved, behavior: 'instant' });
      return button.getBoundingClientRect().top - top;
    };
    scrolls.style.removeProperty('--room');
    // With too little left below to hold it there, leave room.
    const short = Math.ceil(back());
    if (short > 0) {
      // Whatever is empty already would be used up first.
      const last = scrolls.lastElementChild?.getBoundingClientRect().bottom ?? 0;
      const empty = Math.max(0, scrolls.getBoundingClientRect().bottom - last);
      scrolls.style.setProperty('--room', `${Math.ceil(short + empty)}px`);
      back();
    }
    if (button.getAttribute('aria-expanded') !== 'true') return;
    (button.closest('h3') ?? button).nextElementSibling?.scrollIntoView({
      block: 'nearest',
      behavior: 'instant',
    });
  });
  return (button) => {
    ignoreSecondTap();
    used.current = { button, top: button.getBoundingClientRect().top };
  };
}
