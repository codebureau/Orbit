const DOUBLE_TAP_MS = 400;
const SAME_PLACE_PX = 40;

/**
 * Call when a tap has done something. What it does can put another button under the same finger, so
 * the second half of a double tap there is ignored, whatever it would have pressed.
 */
export function ignoreSecondTap(): void {
  const first = window.event;
  // A keyboard or screen reader has no place on the screen, and no double taps.
  if (!(first instanceof MouseEvent) || first.detail === 0) return;
  const { clientX, clientY } = first;
  const stop = (event: MouseEvent) => {
    if (event.detail === 0) return;
    if (Math.hypot(event.clientX - clientX, event.clientY - clientY) > SAME_PLACE_PX) return;
    event.preventDefault();
    event.stopPropagation();
  };
  addEventListener('click', stop, { capture: true });
  setTimeout(() => removeEventListener('click', stop, { capture: true }), DOUBLE_TAP_MS);
}
