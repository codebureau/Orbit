const FAR_PX = 110;
const FLICK_PX = 30;
const FLICK_SPEED = 0.5;
const GOING_MS = 180;

/** Whether something has been typed there that closing would lose. Words to find something by are not kept. */
export const isTyping = (within: Element) =>
  [
    ...within.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input:not([type="search"]), textarea',
    ),
  ].some((field) => field.value !== field.defaultValue);

/** Follows a finger down from where it was put. Let go far enough or fast enough down, it closes. */
export function dragDown(element: HTMLElement, start: PointerEvent, close: () => void): void {
  const { pointerId, clientY, timeStamp } = start;
  let down = 0;
  const watching = new AbortController();
  const { signal } = watching;
  const mine = (then: (event: PointerEvent) => void) => (event: PointerEvent) => {
    if (event.pointerId === pointerId) then(event);
  };
  const move = mine((event) => {
    down = Math.max(0, event.clientY - clientY);
    element.style.transform = down ? `translateY(${down}px)` : '';
  });
  const stop = (closing: boolean) => {
    watching.abort();
    element.style.transform = '';
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || down === 0) return closing ? close() : undefined;
    const from = { transform: `translateY(${down}px)` };
    const to = { transform: closing ? 'translateY(100%)' : 'none' };
    const going = element.animate([from, to], { duration: GOING_MS, easing: 'ease-out' });
    if (closing) going.onfinish = close;
  };
  const up = mine((event) => {
    const speed = down / Math.max(1, event.timeStamp - timeStamp);
    stop((down > FAR_PX || (down > FLICK_PX && speed > FLICK_SPEED)) && !isTyping(element));
  });
  addEventListener('pointermove', move, { signal });
  addEventListener('pointerup', up, { signal });
  addEventListener(
    'pointercancel',
    mine(() => stop(false)),
    { signal },
  );
}
