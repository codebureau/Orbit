import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { dragDown, isTyping } from './drag.ts';
import { Glyph } from './Glyph.tsx';

interface Props {
  title: string;
  /** Beside the title. */
  aside?: ReactNode;
  children: ReactNode;
  onClose: () => void;
}

/**
 * Slides up from the bottom, over the current screen. The way out stays at the top: the cross, dragging
 * the top down, or tapping outside. The last two do nothing while something typed would be lost.
 */
export function Sheet({ title, aside, children, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** A tap that began outside, so letting go there after a drag or a scroll doesn't count. */
  const outside = useRef(false);
  const close = () => dialog.current?.close();

  // Closing it, even when the screen moves on, returns focus to the button that opened it.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // What it is, rather than the way out of it. A field that is the only thing to do asks for it.
    const first =
      element?.querySelector<HTMLElement>('[data-first]') ?? element?.querySelector('h2');
    first?.focus({ preventScroll: true });
    return () => element?.close();
  }, []);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape and the cross do the same
    <dialog
      ref={dialog}
      className="sheet"
      aria-labelledby="sheet-title"
      onClose={(event) => !event.currentTarget.open && onClose()}
      onPointerDown={(event) => {
        const { top } = event.currentTarget.getBoundingClientRect();
        // The dialog itself, above its top, is what is behind it.
        if (event.target !== event.currentTarget || event.clientY >= top) return;
        outside.current = !isTyping(event.currentTarget);
      }}
      onClick={(event) => {
        if (outside.current && event.target === event.currentTarget) close();
        outside.current = false;
      }}
    >
      <header
        onPointerDown={(event) => {
          if (event.button !== 0 || (event.target as Element).closest('button')) return;
          if (dialog.current) dragDown(dialog.current, event.nativeEvent, close);
        }}
      >
        <div>
          <h2 id="sheet-title" tabIndex={-1}>
            {title}
          </h2>
          {aside}
        </div>
        <button className="icon" type="button" aria-label="Close" onClick={close}>
          <Glyph of="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
