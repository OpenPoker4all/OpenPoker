import { useEffect, useRef, useState } from 'react';
import { latestBotHand, learnedLine, moveReason, moveTitle, notesByBot, type BotHand, type BotNote } from '../../lib/botNotes';

type Props = { state: { id: string; handNo: number; botNotes?: readonly BotNote[] } | null; /** The player must act now: the sheet gets out of the way. */ busy: boolean };

/** After a hand: why each bot folded, called or bet, with the numbers it used. */
export function BotMoves({ state, busy }: Props) {
  const [open, setOpen] = useState(false);
  const [hand, setHand] = useState<BotHand | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const tableId = state?.id;

  useEffect(() => { setHand(null); setOpen(false); }, [tableId]);
  // An open sheet keeps the hand being read; the next one waits until it is closed.
  useEffect(() => { if (!open) setHand((previous) => latestBotHand(previous, state)); }, [state, open]);
  useEffect(() => { if (busy) setOpen(false); }, [busy]);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); openerRef.current?.focus(); };
  }, [open]);

  if (!hand) return null;
  return (
    <>
      <button ref={openerRef} type="button" className="bot-moves-btn" aria-haspopup="dialog" aria-label="Why did the bots do that?" title="Why did the bots do that?" onClick={() => setOpen(true)}>BOT ?</button>
      {open && (
        <div className="topt-scrim" onClick={() => setOpen(false)}>
          <div className="topt-sheet bot-moves" role="dialog" aria-modal="true" aria-label="Why the bots moved" onClick={(e) => e.stopPropagation()}>
            <header className="topt-head">
              <b>Why the bots moved</b>
              <button ref={closeRef} type="button" className="topt-close" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
            </header>
            <p className="bot-moves-intro">Hand #{hand.handNo}. The rule to practise: call when your chance of winning is higher than the price.</p>
            {notesByBot(hand.notes).map((bot) => (
              <section key={bot.seat}>
                <h3><span className="bot-badge" title="Computer player">BOT</span> <span translate="no">{bot.nick}</span></h3>
                <ul>{bot.notes.map((note, i) => (
                  <li key={i}><b>{moveTitle(note)}</b><span>{moveReason(note)}</span>{learnedLine(note) && <small>{learnedLine(note)}</small>}</li>
                ))}</ul>
              </section>
            ))}
            <p className="bot-moves-intro">Win chance is the bot's own estimate from its cards and the board, against unknown cards. Its hidden cards stay hidden.</p>
          </div>
        </div>
      )}
    </>
  );
}
