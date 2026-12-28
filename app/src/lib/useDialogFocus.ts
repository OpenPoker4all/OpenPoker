// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';
/** Open windows, the top one last: only that one answers to the keyboard. */
const open: symbol[] = [];

/** Keyboard behaviour of a window: focus moves in and stays in, Escape closes it, and focus goes back afterwards. */
export function useDialogFocus<T extends HTMLElement>(onClose: () => void) {
  const dialog = useRef<T>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = Symbol('window');
    const before = document.activeElement as HTMLElement | null;
    open.push(me);
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      // A native dialog on top (the password question) handles its own keys.
      if (open.at(-1) !== me || !dialog.current || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return; }
      if (event.key !== 'Tab') return;
      const fields = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((field) => field.getClientRects().length > 0);
      const first = fields[0], last = fields.at(-1), active = document.activeElement;
      if (!first || !last) { event.preventDefault(); return; }
      const isOutside = !dialog.current.contains(active) || active === dialog.current;
      if (event.shiftKey && (isOutside || active === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (isOutside || active === last)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      open.splice(open.indexOf(me), 1);
      if (before?.isConnected) before.focus();
    };
  }, []);
  return dialog;
}
