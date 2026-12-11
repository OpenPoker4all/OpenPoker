import { useEffect, useRef, useState } from 'react';
import { playName } from '../../lib/tournamentMoney';
import './flip-entry.css';
import { appLocale } from '../../lib/appLocale';

/**
 * N-Stack registration: the player gets several stacks and chooses how many to start with.
 * The rest stay in reserve and can be added at the table later.
 */
export function StackChoiceDialog({ event, busy, onRegister, onClose }: {
  event: { id: string; name: string; n_stacks: number; starting_stack: number };
  busy: boolean; onRegister: (startStacks: number) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState(1);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const total = Math.max(1, Number(event.n_stacks) || 1);
  const perStack = Number(event.starting_stack) || 0;
  const options = Array.from({ length: total }, (_, i) => i + 1);

  return <dialog ref={dialog} className="flip-entry-dialog stack-choice-dialog" aria-labelledby="stack-choice-title" onCancel={onClose}>
    <h2 id="stack-choice-title">{playName(event.name)}</h2>
    <p>You receive {total} stacks of {perStack.toLocaleString(appLocale())} chips. Choose how many to start with. The rest stay in reserve: you can add them at the table during late registration, and any left are added when it closes.</p>
    <fieldset className="stack-choice-options" disabled={busy}>
      <legend>Stacks to start with</legend>
      {options.map((count) => (
        <label key={count} className={count === chosen ? 'selected' : undefined}>
          <input type="radio" name="start-stacks" value={count} checked={count === chosen} onChange={() => setChosen(count)} />
          <span>{count} {count === 1 ? 'stack' : 'stacks'}</span>
          <small>{(count * perStack).toLocaleString(appLocale())} chips in play · {total - count} in reserve</small>
        </label>
      ))}
    </fieldset>
    <div className="flip-entry-actions">
      <button disabled={busy} onClick={() => onRegister(chosen)}>Register</button>
      <button disabled={busy} onClick={onClose}>Cancel</button>
    </div>
  </dialog>;
}
