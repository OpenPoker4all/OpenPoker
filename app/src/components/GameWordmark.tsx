import React, { useId } from 'react';

// Lettered logos for the game strip: each format reads as a product with a name, in gold, chrome
// and its own colour, drawn as SVG type. Every run has a fixed `textLength`, so a logo keeps its
// shape whichever heavy font the system has.

type Paint = 'gold' | 'chrome' | 'accent' | 'white';
type Run = { text: string; x: number; y: number; size: number; len: number; paint: Paint; anchor?: 'start' | 'middle' };
type Mark = { width: number; accent: readonly [string, string, string]; runs: readonly Run[]; extra?: (ids: Ids) => React.ReactNode };
type Ids = Record<Paint, string>;

const HEIGHT = 30;
const FONT = "'Arial Black', 'Helvetica Neue', Arial, sans-serif";

export const WORDMARKS: Readonly<Record<string, Mark>> = {
  aof: {
    width: 84, accent: ['#ffb3a6', '#e8343f', '#8a0d17'],
    runs: [
      { text: 'ALL-IN', x: 42, y: 14, size: 15, len: 74, paint: 'accent', anchor: 'middle' },
      { text: 'OR FOLD', x: 42, y: 27.5, size: 10.5, len: 58, paint: 'chrome', anchor: 'middle' },
    ],
  },
  rush: {
    width: 76, accent: ['#c8fff6', '#22d0bd', '#0a6b64'],
    runs: [
      { text: 'FAST', x: 22, y: 14, size: 15, len: 46, paint: 'accent' },
      { text: 'FOLD', x: 26, y: 28.5, size: 15, len: 46, paint: 'chrome' },
    ],
    extra: (ids) => (
      <g stroke={`url(#${ids.accent})`} strokeWidth="2.2" strokeLinecap="round">
        <line x1="4" y1="6" x2="17" y2="6" /><line x1="1" y1="11.5" x2="17" y2="11.5" /><line x1="7" y1="17" x2="20" y2="17" />
      </g>
    ),
  },
  holdem: {
    width: 86, accent: ['#fff3c4', '#f2c45c', '#a8741c'],
    runs: [{ text: "HOLD'EM", x: 19, y: 21.5, size: 16.5, len: 65, paint: 'gold' }],
    extra: (ids) => (
      <path fill={`url(#${ids.chrome})`} stroke="#140a03" strokeWidth="1.4" paintOrder="stroke"
        d="M8.5 6c3 3.6 7.2 6.1 7.2 9.6a3.4 3.4 0 0 1-5.6 2.6l1.1 4.3H5.8l1.1-4.3a3.4 3.4 0 0 1-5.6-2.6C1.3 12.1 5.5 9.6 8.5 6z" />
    ),
  },
  plo: {
    width: 56, accent: ['#d6e6ff', '#4d8cff', '#173c8f'],
    runs: [
      { text: 'PLO', x: 28, y: 20, size: 21, len: 50, paint: 'accent', anchor: 'middle' },
      { text: 'OMAHA', x: 28, y: 28.5, size: 7.5, len: 40, paint: 'chrome', anchor: 'middle' },
    ],
  },
  short: {
    width: 72, accent: ['#ffdcaa', '#ff8a2a', '#9b3a06'],
    runs: [
      { text: 'SHORT', x: 36, y: 14, size: 14.5, len: 64, paint: 'accent', anchor: 'middle' },
      { text: 'DECK', x: 36, y: 28.5, size: 14.5, len: 44, paint: 'chrome', anchor: 'middle' },
    ],
    extra: (ids) => (
      <g fill={`url(#${ids.accent})`} stroke="#140a03" strokeWidth="1" paintOrder="stroke">
        <path d="M6 18.5l3.2 4.3L6 27.1l-3.2-4.3z" /><path d="M66 18.5l3.2 4.3L66 27.1l-3.2-4.3z" />
      </g>
    ),
  },
  spin: {
    width: 84, accent: ['#ff9aa3', '#e2333f', '#7d0b15'],
    runs: [
      { text: 'JACKPOT', x: 42, y: 13.5, size: 14, len: 78, paint: 'gold', anchor: 'middle' },
      { text: 'SNG', x: 42, y: 27, size: 10, len: 26, paint: 'white', anchor: 'middle' },
    ],
    extra: (ids) => <rect x="24" y="17.2" width="36" height="12.3" rx="6.1" fill={`url(#${ids.accent})`} stroke="#f2c45c" strokeWidth="1" />,
  },
  battle: {
    width: 84, accent: ['#eed9ff', '#a666ff', '#4b1b8c'],
    runs: [
      { text: 'BATTLE', x: 42, y: 14, size: 15, len: 70, paint: 'accent', anchor: 'middle' },
      { text: 'ROYALE', x: 42, y: 27.5, size: 10.5, len: 54, paint: 'chrome', anchor: 'middle' },
    ],
  },
};

/** The game's lettered logo, or null for tabs that keep a plain label (Home). */
export function GameWordmark({ game }: { game: string }) {
  const uid = useId().replace(/:/g, '');
  const mark = WORDMARKS[game];
  if (!mark) return null;
  const ids: Ids = { gold: `${uid}g`, chrome: `${uid}c`, accent: `${uid}a`, white: `${uid}w` };
  const [hi, mid, lo] = mark.accent;
  return (
    <svg className={`mode-tab-mark mark-${game}`} viewBox={`0 0 ${mark.width} ${HEIGHT}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={ids.gold} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff6d6" /><stop offset=".45" stopColor="#f3d27a" /><stop offset="1" stopColor="#b9852e" />
        </linearGradient>
        <linearGradient id={ids.chrome} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" /><stop offset=".48" stopColor="#d3d8e0" /><stop offset=".52" stopColor="#8d94a0" /><stop offset="1" stopColor="#eef1f5" />
        </linearGradient>
        <linearGradient id={ids.accent} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={hi} /><stop offset=".5" stopColor={mid} /><stop offset="1" stopColor={lo} />
        </linearGradient>
        <linearGradient id={ids.white} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#ffe9c2" />
        </linearGradient>
      </defs>
      {mark.extra?.(ids)}
      {mark.runs.map((r) => (
        <text
          key={r.text}
          x={r.x} y={r.y} textAnchor={r.anchor ?? 'start'} textLength={r.len} lengthAdjust="spacingAndGlyphs"
          fontFamily={FONT} fontWeight={900} fontSize={r.size} fill={`url(#${ids[r.paint]})`}
          stroke="#140a03" strokeWidth={r.size > 12 ? 2.6 : 2} strokeLinejoin="round" paintOrder="stroke"
        >
          {r.text}
        </text>
      ))}
    </svg>
  );
}
