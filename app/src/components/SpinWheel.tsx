import React, { useEffect, useRef, useState } from 'react';
import { isMotionOff } from '../lib/motion';
import { SPIN_TURN_MS, SPIN_WHEEL_MULTIPLIERS, sliceAngle, slicePath, wheelTurn } from '../lib/spinWheel';
import './spin-wheel.css';

const SLICE_PATH = slicePath(142);
const BULBS = Array.from({ length: 24 }, (_, i) => i * 15);
const tone = (m: number): string => (m >= 100 ? 'gold' : m >= 10 ? 'ruby' : m % 2 ? 'violet' : 'blue');
const quick = () => isMotionOff() || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Turns to the multiplier the server drew and only then names it and shows `children` (the prize). */
export function SpinWheel({ multiplier, onLand, children }: { multiplier: number; onLand?: () => void; children: React.ReactNode }) {
  const turn = wheelTurn(multiplier);
  const [still] = useState(() => turn === null || quick());
  const [turning, setTurning] = useState(false);
  const [landed, setLanded] = useState(still);
  const land = useRef(onLand);
  land.current = onLand;
  useEffect(() => {
    if (still) { land.current?.(); return undefined; }
    const start = window.setTimeout(() => setTurning(true), 40);
    const stop = window.setTimeout(() => { setLanded(true); land.current?.(); }, SPIN_TURN_MS + 80);
    return () => { window.clearTimeout(start); window.clearTimeout(stop); };
  }, [still]);
  const angle = turning || still ? turn ?? 0 : 0;
  return (
    <>
      <div className={'spin-wheel' + (landed ? ' is-landed' : '') + (multiplier >= 10 ? ' is-big' : '')} role="img" aria-label={landed ? `Multiplier ${multiplier}x` : 'The prize wheel is turning'}>
        <svg viewBox="-170 -170 340 340" aria-hidden="true">
          <defs>
            <linearGradient id="spin-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff3c4" /><stop offset=".35" stopColor="#c48a2c" /><stop offset=".6" stopColor="#ffe59a" /><stop offset="1" stopColor="#7a4a10" /></linearGradient>
            <radialGradient id="spin-shade" cx="0" cy="0" r="142" gradientUnits="userSpaceOnUse"><stop offset=".3" stopColor="#000" stopOpacity=".55" /><stop offset=".7" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".3" /></radialGradient>
            <radialGradient id="spin-hub" cx="35%" cy="28%"><stop offset="0" stopColor="#fff6d6" /><stop offset=".5" stopColor="#e9b84c" /><stop offset="1" stopColor="#7c4d10" /></radialGradient>
          </defs>
          <circle r="166" fill="url(#spin-rim)" /><circle r="152" fill="#1a0f24" />
          {BULBS.map((a, i) => <circle key={a} className="spin-bulb" r="3.6" cy="-159" transform={`rotate(${a})`} style={{ animationDelay: `${(i % 3) * 0.16}s` }} />)}
          <g className="spin-disc" style={{ transform: `rotate(${angle}deg)`, transitionDuration: `${still ? 0 : SPIN_TURN_MS}ms` }}>
            {SPIN_WHEEL_MULTIPLIERS.map((m, i) => (
              <g key={m} transform={`rotate(${sliceAngle(i)})`} className={`spin-slice is-${tone(m)}` + (landed && m === multiplier ? ' is-hit' : '')}>
                <path d={SLICE_PATH} />
                <text y="-104" textAnchor="middle" fontSize={m > 999 ? 21 : 29}>{m > 999 ? `${m / 1000}K×` : `${m}×`}</text>
              </g>
            ))}
            <circle r="142" fill="url(#spin-shade)" />
          </g>
          <circle r="52" fill="#1a0f24" /><circle r="47" fill="url(#spin-hub)" />
          <path d="M0 -128L-15 -166H15Z" fill="url(#spin-rim)" stroke="#2b1606" strokeWidth="2.5" />
        </svg>
        {landed && <b className="spin-result">{multiplier}×</b>}
      </div>
      <div className={'spin-reveal' + (landed ? ' is-shown' : '')} aria-hidden={!landed}>{children}</div>
    </>
  );
}
