import { BotProgress } from './BotProgress';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import type { AcademyState } from '../../lib/academy';
import { useApp } from '../../lib/store';
import './beat-bots.css';

const cards = (list: number[]) =>
  list.map((c) => (
    <b className={c >= 13 && c < 39 ? 'bb-red' : ''} key={c}>
      {'23456789TJQKA'[c % 13]}
      {'♠♥♦♣'[Math.floor(c / 13)]}
    </b>
  ));
export function BeatBots() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="bb-entry" onClick={() => setOpen(true)}>
        Beat the Bots <span>9-max · Free practice &nbsp; ›</span>
      </button>
      {open && <PracticePortal close={() => setOpen(false)} />}
    </>
  );
}

function PracticePortal({ close }: { close: () => void }) {
  const { user } = useApp();
  return createPortal(<Practice key={user?.id} address={user?.email || ''} close={close} />, document.body);
}

function Practice({ address, close }: { address: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [g, set] = useState<AcademyState>({});
  const [busy, wait] = useState(false),
    [error, fail] = useState('');
  const [opt, consent] = useState(false),
    [email, edit] = useState(address),
    [code, enter] = useState(''),
    [asked, requested] = useState(false);
  const [size, raise] = useState(0),
    [hand, select] = useState(0),
    [who, view] = useState('');
  async function send(op: string, extra: object = {}) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      const next = await api.beatBots({ op, id: g.id, turn: g.turn, ...extra });
      if (next.requested) {
        requested(true);
        enter('');
        return;
      }
      set(next);
      raise(next.minimum || 0);
      if (op === 'start') {
        consent(false);
        requested(false);
        enter('');
        select(0);
        view('');
      }
      if (op !== 'resume') ref.current?.scrollTo(0, 0);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not connect. Reopen to resume.');
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    void send('resume');
    return () => dialog.close();
  }, []);
  useEffect(() => {
    if (g.delivery !== 'queued') return;
    const timer = setTimeout(() => void send('resume'), 10000);
    return () => clearTimeout(timer);
  }, [g]);
  function save() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([g.full!], { type: 'text/plain;charset=utf-8' }));
    link.download = 'tournament-' + g.id + '.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
  }
  const selected = g.hands?.[hand];
  const move = (action: number, to?: number) => void send('move', { choice: { action, to } });
  return (
    <dialog className="bb-game" ref={ref} aria-labelledby="bb-title" onCancel={close}>
      <header>
        <strong id="bb-title">Beat the Bots</strong>
        <button aria-label="Close practice" onClick={close}>
          Close
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <BotProgress />
      <fieldset disabled={busy}>
        {g.ready ? (
          <>
            <h2>One seat for you. Eight bots.</h2>
            <p>
              No-Limit Texas Hold’em · 1,500 chips · No buy-in or cash prizes. Blinds start at 10/20 and
              double every eight hands. Finish in the top three to make the money in this simulation.
            </p>
            <p>After the last hand, review everyone’s cards and see why each bot folded, called or raised.</p>
            {g.mailAvailable ? (
              <section>
                <label>
                  <input type="checkbox" checked={opt} onChange={(e) => consent(e.target.checked)} /> Email me
                  the full analysis when this tournament ends
                </label>
                {opt && (
                  <>
                    <p>
                      We’ll send a verification code, then one report with all hands and private cards. You
                      can cancel delivery while playing.
                    </p>
                    <label>
                      Email address{' '}
                      <input
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          edit(e.target.value);
                          requested(false);
                          enter('');
                        }}
                      />
                    </label>
                    <button disabled={!email.trim()} onClick={() => send('code', { email: email.trim() })}>
                      {asked ? 'Resend code' : 'Send code'}
                    </button>
                    {asked && (
                      <label>
                        Six-digit code · expires in 10 minutes{' '}
                        <input
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          value={code}
                          onChange={(e) => enter(e.target.value)}
                        />
                      </label>
                    )}
                  </>
                )}
              </section>
            ) : (
              <p>Email delivery is unavailable. You can download your full review after the game.</p>
            )}
            <button
              className="bb-go"
              disabled={opt && (!asked || !/^\d{6}$/.test(code))}
              onClick={() =>
                send('start', { emailReport: opt, ...(opt ? { email: email.trim(), code } : {}) })
              }
            >
              {opt ? 'Verify and start' : 'Start tournament'}
            </button>
          </>
        ) : g.done ? (
          <>
            <h2>You finished {g.standings?.find((x) => x.name === 'You')?.place} of 9</h2>
            <p>{g.standings?.map((x) => x.place + '. ' + x.name).join(' · ')}</p>
            <p role="status">
              {g.delivery
                ? {
                    queued: 'Your analysis is queued for email.',
                    sent: 'Your analysis was accepted by the email service.',
                    failed: 'Email delivery failed. Save your review below.',
                  }[g.delivery]
                : 'Email was off for this game.'}
            </p>
            <button className="bb-go" onClick={save}>
              Download full analysis
            </button>
            <button onClick={() => set({ ready: true, mailAvailable: g.mailAvailable })}>Play again</button>
            <p>Save before starting again. The latest game is available for 24 hours.</p>
            <h2>Hand review</h2>
            <select aria-label="Hand" value={hand} onChange={(e) => select(+e.target.value)}>
              {g.hands?.map((h, i) => (
                <option key={i} value={i}>
                  Hand {h.number}
                </option>
              ))}
            </select>
            <select aria-label="Perspective" value={who} onChange={(e) => view(e.target.value)}>
              <option value="">All players</option>
              {g.standings?.map((x) => (
                <option key={x.name}>{x.name}</option>
              ))}
            </select>
            <pre>{selected?.summary}</pre>
            {selected?.decisions
              .filter((x) => !who || x.name === who)
              .map((x, i) => (
                <pre key={i}>{x.text}</pre>
              ))}
            {who && !selected?.decisions.some((x) => x.name === who) && (
              <p>No decision by this player in this hand.</p>
            )}
          </>
        ) : g.seats ? (
          <>
            <h2>
              Hand {g.number} · Pot {g.pot}
            </h2>
            <p>
              Blinds {g.bb! / 2}/{g.bb} · {g.position} · Started {g.rank} of {g.seats.length} ·{' '}
              {g.seats.length === 4
                ? 'Bubble'
                : g.seats.length <= 3
                  ? 'In the money'
                  : 'Top 3 paid in practice'}
            </p>
            <section>
              <div className="bb-seats">
                {g.seats.map((s) => (
                  <div key={s.name} className={s.folded ? 'bb-fold' : ''}>
                    <strong>
                      {s.name} · {s.position}
                    </strong>
                    <br />
                    {s.stack} {s.folded ? 'folded' : s.bet ? '· in ' + s.bet : ''}
                  </div>
                ))}
              </div>
              <p className="bb-cards">{g.board?.length ? cards(g.board) : 'Preflop'}</p>
              <div className="bb-cards">You {cards(g.hole!)}</div>
            </section>
            {!!g.price && <button onClick={() => move(0)}>Fold</button>}
            <button className="bb-go" onClick={() => move(1)}>
              {g.price ? 'Call ' + g.price : 'Check'}
            </button>
            {g.can && (
              <>
                <button onClick={() => move(2, g.max)}>All-in {g.max}</button>
                <div>
                  <label>
                    Bet / raise to{' '}
                    <input
                      type="number"
                      min={g.minimum}
                      max={g.max}
                      value={size}
                      onChange={(e) => raise(+e.target.value)}
                    />
                  </label>
                  <button
                    disabled={!Number.isInteger(size) || size < g.minimum! || size > g.max!}
                    onClick={() => move(2, size)}
                  >
                    Confirm
                  </button>
                </div>
              </>
            )}
            <p>
              {g.actions
                ?.map((a) => ['Preflop', 'Flop', 'Turn', 'River'][a.street] + ' · ' + a.name + ' ' + a.label)
                .join(' / ')}
            </p>
            {g.emailReport && <button onClick={() => send('cancelEmail')}>Cancel email delivery</button>}
          </>
        ) : busy ? (
          'Opening table…'
        ) : (
          <button onClick={() => send('resume')}>Reconnect</button>
        )}
      </fieldset>
    </dialog>
  );
}
