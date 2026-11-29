import React from 'react';

/** Metal colours per trophy, Classic to the DanGG Grand Trophy: [light, deep]. */
const METALS: Record<string, readonly [string, string]> = {
  classic: ['#e0b07a', '#8a5a32'],
  special: ['#f0a070', '#9a4a22'],
  silver: ['#f4f7fa', '#8c98a6'],
  gold: ['#ffe58a', '#b8862a'],
  emerald: ['#8af0bf', '#1f7d52'],
  sapphire: ['#9cc8ff', '#2257a8'],
  ruby: ['#ff9aa8', '#a3182e'],
  platinum: ['#ffffff', '#a9b6c4'],
  diamond: ['#e4fbff', '#4fb8e0'],
  'royal-flush': ['#d8b8ff', '#5b2fb0'],
  champion: ['#ffd38a', '#c2661a'],
  legend: ['#ffb08a', '#b23a12'],
  crown: ['#fff2a0', '#c79a12'],
  grand: ['#ffd0d6', '#c21f3a'],
};

/** A trophy cup drawn in its tier's metal; the Grand Trophy wears a spade on top. */
export function TrophyCup({ id, size = 64 }: { id: string; size?: number }) {
  const [light, deep] = METALS[id] ?? METALS.classic;
  const grad = `cup-${id}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="trophy-cup">
      <defs>
        <linearGradient id={grad} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={deep} />
        </linearGradient>
      </defs>
      <path d="M18 10h28v8c0 9-6 16-14 16s-14-7-14-16z" fill={`url(#${grad})`} />
      <path d="M18 14h-7c0 8 4 12 9 13M46 14h7c0 8-4 12-9 13" fill="none" stroke={`url(#${grad})`} strokeWidth="3.5" strokeLinecap="round" />
      <rect x="29" y="33" width="6" height="9" fill={deep} />
      <path d="M22 42h20l3 8H19z" fill={`url(#${grad})`} />
      <rect x="16" y="50" width="32" height="5" rx="1.5" fill={deep} />
      <path d="M25 13c1 6 3 10 6 13" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="2" strokeLinecap="round" />
      {id === 'grand' && <path d="M32 1c3 4 7 5 7 8a3.5 3.5 0 0 1-6 2l1 3h-4l1-3a3.5 3.5 0 0 1-6-2c0-3 4-4 7-8z" fill="#ffe08a" />}
    </svg>
  );
}
