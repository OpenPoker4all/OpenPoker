import { useCallback, useState } from 'react';
import type { ReactionId } from '../../lib/tableChat';
import { ReactionPicker } from './ReactionPicker';

type Props = { onReact: (id: ReactionId) => void };

/** Smiley under your own name plate, as on GGPoker: one tap opens the reactions right at your seat. */
export function HeroEmote({ onReact }: Props) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    // The seat opens player notes on click; taps here must stay with the emotes.
    <span className="hero-emote" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="hero-emote-btn" aria-haspopup="menu" aria-expanded={open}
        aria-label="Emoticons" data-tip="Reaction" onClick={() => setOpen((v) => !v)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="currentColor" />
          <circle cx="8.8" cy="10" r="1.4" fill="#1b1d16" /><circle cx="15.2" cy="10" r="1.4" fill="#1b1d16" />
          <path d="M7.6 13.6a4.8 4.8 0 0 0 8.8 0" fill="none" stroke="#1b1d16" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      {open && <ReactionPicker onPick={onReact} onClose={close} />}
    </span>
  );
}
