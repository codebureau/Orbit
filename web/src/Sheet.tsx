import { type ReactNode, useLayoutEffect, useRef } from 'react';

interface Props {
  title: string;
  children: ReactNode;
  onClose: () => void;
}

/** Slides up from the bottom, over the current screen. */
export function Sheet({ title, children, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  // Closing it, even when the screen moves on, returns focus to the button that opened it.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="sheet"
      aria-labelledby="sheet-title"
      onClose={(event) => !event.currentTarget.open && onClose()}
    >
      <h2 id="sheet-title">{title}</h2>
      {children}
      <button className="quiet" type="button" onClick={() => dialog.current?.close()}>
        Close
      </button>
    </dialog>
  );
}
