import React, { useEffect, useRef } from 'react';
import './session-replaced.css';

export function SessionReplaced({ onLogin, onDismiss }: { onLogin: () => void; onDismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className="session-replaced" aria-labelledby="session-title"
      aria-describedby="session-reason session-help" onCancel={onDismiss}>
      <svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M24 3 7 10v12c0 11 8 18 17 23 9-5 17-12 17-23V10Z" />
        <rect x="17" y="21" width="14" height="11" rx="2" />
        <path d="M20 21v-4a4 4 0 0 1 8 0v4m-4 5v1" />
      </svg>
      <h2 id="session-title">You’ve been signed out</h2>
      <p id="session-reason">Your account was accessed on another device or browser. Only one session can be active at a time.</p>
      <p id="session-help">If this wasn’t you, change your password.</p>
      <button type="button" onClick={onLogin}>Log in</button>
      <button type="button" onClick={onDismiss}>Dismiss</button>
    </dialog>
  );
}
