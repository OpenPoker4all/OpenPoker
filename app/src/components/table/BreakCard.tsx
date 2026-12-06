import { useEffect, useRef, useState } from 'react';
import './break-card.css';
import { appLocale } from '../../lib/appLocale';

const TICK_MS = 1000;
const two = (n: number) => String(n).padStart(2, '0');

/**
 * Centered card on the felt during a synchronized tournament break: how long until play
 * resumes, the clock time it resumes, a draining progress bar and the level that follows.
 * Pointer events pass through, so chat and the menu stay usable during the break.
 */
export function BreakCard({ breakUntil, level, sb, bb }: {
  breakUntil?: number | null; level?: number; sb: number; bb: number;
}) {
  const [now, setNow] = useState(Date.now());
  const total = useRef<{ until: number; ms: number } | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);

  const left = Math.max(0, (breakUntil ?? 0) - now);
  if (!breakUntil || left <= 0) return null;
  // The break length is the remaining time when this break was first seen.
  if (total.current?.until !== breakUntil) total.current = { until: breakUntil, ms: left };
  const fraction = Math.min(1, left / Math.max(1, total.current.ms));
  const secs = Math.ceil(left / 1000);
  const resumes = new Date(breakUntil).toLocaleTimeString(appLocale(), { hour: 'numeric', minute: '2-digit' });

  return (
    <section className="break-card" role="status" aria-live="polite" aria-label={`Break, play resumes at ${resumes}`}>
      <span className="break-card-badge">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9Zm13 1h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3" /></svg>
        Break
      </span>
      <b className="break-card-time">{Math.floor(secs / 60)}:{two(secs % 60)}</b>
      <p className="break-card-sub">Play resumes at {resumes}</p>
      <div className="break-card-track" aria-hidden="true"><i style={{ transform: `scaleX(${fraction})` }} /></div>
      <dl className="break-card-next">
        <div><dt>Level</dt><dd>{level ?? 1}</dd></div>
        <div><dt>Blinds</dt><dd>{sb.toLocaleString(appLocale())}/{bb.toLocaleString(appLocale())}</dd></div>
      </dl>
    </section>
  );
}
