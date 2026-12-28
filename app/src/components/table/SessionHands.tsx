import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { finishedHands, mergeHands, profitLine, roiLabel, sessionStats, signed, type SessionHand } from '../../lib/sessionStats';
import './session-hands.css';

type Props = {
  tableId: string;
  /** The hand still on the table: its result stays out until the cards have shown it. */
  handOnTable: number | null;
  format: (amount: number) => string;
};

const SHOWN_HANDS = 60;
const CHART = { width: 260, height: 40 };
const SUITS: Readonly<Record<string, string>> = { c: '♣', d: '♦', h: '♥', s: '♠' };
const OUTCOMES = { won: 'Won', lost: 'Lost', tie: 'Tie', free: 'Folded' } as const;
const toneOf = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : '');

function Cards({ cards }: { cards: string[] }) {
  return (
    <span className="shand-cards" translate="no">
      {cards.map((card) => <b key={card} className={`shand-card s-${card[1]}`}>{card[0] === 'T' ? '10' : card[0]}{SUITS[card[1]]}</b>)}
    </span>
  );
}

function Tile({ label, value, tone = '', title }: { label: string; value: string; tone?: string; title?: string }) {
  return <div className="shand-tile" title={title}><dt>{label}</dt><dd className={tone} translate="no">{value}</dd></div>;
}

/** Loads the session once, then only the hands saved since. */
function useSessionHands(tableId: string, handOnTable: number | null) {
  const [hands, setHands] = useState<SessionHand[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const newest = useRef(0);
  useEffect(() => { newest.current = 0; setHands([]); setStatus('loading'); }, [tableId]);
  useEffect(() => {
    let active = true;
    api.sessionHands(tableId, newest.current).then(({ hands: fresh, gapMs }) => {
      if (!active) return;
      newest.current = Math.max(newest.current, ...fresh.map((h) => h.id));
      setHands((known) => mergeHands(known, fresh, gapMs));
      setStatus('ready');
    }).catch(() => { if (active) setStatus('failed'); });
    return () => { active = false; };
  }, [tableId, handOnTable, attempt]);
  return { hands: finishedHands(hands, tableId, handOnTable), status, retry: () => { setStatus('loading'); setAttempt((n) => n + 1); } };
}

/** The player's own hands and results since they sat down. */
export function SessionHands({ tableId, handOnTable, format }: Props) {
  const { hands, status, retry } = useSessionHands(tableId, handOnTable);
  if (!hands.length) {
    return (
      <div className="shand-empty" role="status">
        {status === 'loading' && 'Loading…'}
        {status === 'ready' && 'Your finished hands will appear here.'}
        {status === 'failed' && <>Your hands could not be loaded. <button type="button" onClick={retry}>Try again</button></>}
      </div>
    );
  }
  const stats = sessionStats(hands);
  const line = profitLine(hands, CHART.width, CHART.height);
  return (
    <div className="shand">
      <dl className="shand-tiles">
        <Tile label="Hands" value={String(stats.hands)} />
        <Tile label="Won" value={String(stats.won)} />
        <Tile label="Lost" value={String(stats.lost)} />
        <Tile label="Tie" value={String(stats.tied)} />
        <Tile label="Profit" value={signed(stats.profit, format)} tone={toneOf(stats.profit)} />
        <Tile label="ROI" value={roiLabel(stats.roi)} tone={toneOf(stats.roi ?? 0)} title="Profit compared with the chips you put into pots" />
      </dl>
      {line && (
        <svg className={`shand-chart ${toneOf(stats.profit)}`} viewBox={`0 0 ${CHART.width} ${CHART.height}`} preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" x2={CHART.width} y1={line.zeroY} y2={line.zeroY} />
          <polyline points={line.points} />
        </svg>
      )}
      <ol className="shand-list" tabIndex={0} aria-label="My hands">
        {hands.slice(0, SHOWN_HANDS).map((h) => (
          <li key={h.id}>
            <Cards cards={h.cards} />
            <span className="shand-outcome">{OUTCOMES[h.outcome]}</span>
            <span className={`shand-net ${toneOf(h.net)}`} translate="no">{signed(h.net, format)}</span>
          </li>
        ))}
      </ol>
      {stats.free > 0 && <p className="shand-note"><span>Folded before betting</span>: <span translate="no">{stats.free}</span></p>}
    </div>
  );
}
