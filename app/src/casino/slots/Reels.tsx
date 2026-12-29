import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { isMotionOff } from '../../lib/motion';
import { REELS, ROWS, reelStrip, winningCells, type ReelPlan, type SlotLine } from '../logic/reels';
import { pause } from '../ui/useCasino';
import { SYMBOL_KEYS, symbolArt, symbolName } from './symbols';

export type Grid = readonly (readonly string[])[];
export type ReelsHandle = Readonly<{
  start: () => void;
  land: (grid: Grid, plan: readonly ReelPlan[], onReel: (reel: number, suspenseNext: boolean) => void) => Promise<void>;
}>;

const LOOP_SYMBOLS = 14;
const LOOP_MS = 420;
const LAND_FILLER = 6;
const LAND_MS = 430;
const anySymbol = () => SYMBOL_KEYS[Math.floor(Math.random() * SYMBOL_KEYS.length)];
const at = (cells: number) => `translateY(calc(var(--cell) * ${-cells}))`;
/** One hidden symbol sits above the window, so a reel can overshoot without showing a gap. */
const atRest = (column: readonly string[]) => [anySymbol(), ...column];

const Strip = memo(function Strip({ game, symbols, lit }: { game: string; symbols: readonly string[]; lit: string }) {
  return (
    <>
      {symbols.map((s, i) => (
        <span key={i} className={'cg-sym' + (s === 'wild' ? ' is-wild' : '') + (lit.includes(String(i - 1)) && i > 0 ? ' is-lit' : '')}>
          <img src={symbolArt(game, s)} alt="" draggable={false} />
        </span>
      ))}
    </>
  );
});

type Props = Readonly<{
  game: string; initial: Grid; paylines: readonly (readonly number[])[];
  /** The winning lines to draw; `active` picks one, null shows them all. */
  lines: readonly SlotLine[]; active: number | null;
}>;

/** Five reels. The server's grid is known before a reel slows down; this only shows it. */
export const Reels = forwardRef<ReelsHandle, Props>(function Reels({ game, initial, paylines, lines, active }, ref) {
  const [strips, setStrips] = useState<readonly (readonly string[])[]>(() => initial.map(atRest));
  const [suspense, setSuspense] = useState<number | null>(null);
  const [moving, setMoving] = useState<readonly boolean[]>(() => Array.from({ length: REELS }, () => false));
  const els = useRef<(HTMLDivElement | null)[]>([]);
  const running = useRef<(Animation | undefined)[]>([]);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; running.current.forEach((a) => a?.cancel()); }; }, []);

  const setReel = useCallback((reel: number, strip: readonly string[], isMoving: boolean) => {
    flushSync(() => {
      setStrips((all) => all.map((s, i) => (i === reel ? strip : s)));
      setMoving((all) => all.map((m, i) => (i === reel ? isMoving : m)));
    });
  }, []);

  useImperativeHandle(ref, () => ({
    start: () => {
      if (isMotionOff()) return;
      const loops = Array.from({ length: REELS }, () => {
        const run = Array.from({ length: LOOP_SYMBOLS }, anySymbol);
        return [...run, ...run.slice(0, ROWS + 1)];
      });
      flushSync(() => { setStrips(loops); setMoving(loops.map(() => true)); });
      running.current = els.current.map((el, i) => el?.animate(
        [{ transform: at(LOOP_SYMBOLS) }, { transform: at(0) }], { duration: LOOP_MS + i * 14, iterations: Infinity, easing: 'linear' },
      ));
    },
    land: async (grid, plan, onReel) => {
      const began = performance.now();
      await Promise.all(grid.map(async (column, reel) => {
        const { stopAt } = plan[reel];
        const landMs = Math.min(LAND_MS, stopAt);
        await pause(stopAt - landMs - (performance.now() - began));
        if (!alive.current) return;
        const still = isMotionOff();
        if (!still) {
          const strip = [anySymbol(), ...reelStrip(column, Array.from({ length: ROWS }, anySymbol), SYMBOL_KEYS, LAND_FILLER)];
          setReel(reel, strip, true);
          running.current[reel]?.cancel();
          const motion = els.current[reel]?.animate([
            { transform: at(strip.length - ROWS), easing: 'cubic-bezier(.22,.6,.4,1)' },
            { transform: at(0.8), offset: 0.7, easing: 'ease-in-out' },
            { transform: at(1.05), offset: 0.88, easing: 'ease-out' },
            { transform: at(1) },
          ], { duration: landMs });
          // The reel is heard and felt when it hits its stop, not when the bounce ends.
          await pause(landMs * 0.68);
          if (!alive.current) return;
          onReel(reel, !!plan[reel + 1]?.suspense);
          setSuspense(plan[reel + 1]?.suspense ? reel + 1 : null);
          await motion?.finished.catch(() => undefined);
          if (!alive.current) return;
        } else onReel(reel, false);
        setReel(reel, atRest(column), false);
      }));
      if (alive.current) setSuspense(null);
    },
  }), [setReel]);

  const shown = active === null ? lines : lines.slice(active, active + 1);
  const lit = new Set(shown.flatMap((l) => (paylines.length ? winningCells(l, paylines).map(([c, r]) => `${c}:${r}`) : [])));
  const reading = strips.map((s) => s.slice(1, 1 + ROWS).map((k) => symbolName(game, k)).join(', ')).join('; ');
  const still = !moving.some(Boolean);
  return (
    <div className={'cg-reels' + (lit.size ? ' has-win' : '')} role="img" aria-label={still ? `Reels: ${reading}` : 'Reels spinning'}>
      {strips.map((symbols, reel) => (
        <div key={reel} className={'cg-reel' + (moving[reel] ? ' is-moving' : '') + (suspense === reel ? ' is-suspense' : '')}>
          <div className="cg-strip" ref={(el) => { els.current[reel] = el; }}>
            <Strip game={game} symbols={symbols} lit={moving[reel] ? '' : [0, 1, 2].filter((r) => lit.has(`${reel}:${r}`)).join('')} />
          </div>
        </div>
      ))}
      {!!shown.length && !!paylines.length && still && (
        <svg className="cg-lines" viewBox="0 0 500 300" preserveAspectRatio="none" aria-hidden="true">
          {shown.map((l) => {
            const points = paylines[l.line].map((row, reel) => `${reel * 100 + 50},${row * 100 + 50}`);
            return (
              <g key={l.line}>
                <polyline points={points.join(' ')} className="cg-line-rest" />
                <polyline points={points.slice(0, l.count).join(' ')} className="cg-line-glow" />
                <polyline points={points.slice(0, l.count).join(' ')} className="cg-line" />
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
});
