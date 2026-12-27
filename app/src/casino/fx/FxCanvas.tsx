import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { isMotionOff } from '../../lib/motion';
import { advance, draw, emit, type Emit, type Particle, type ParticleKind } from './particles';

export type Ambience = Readonly<{ kind: ParticleKind; perSecond: number; from: 'top' | 'anywhere' }>;
/** Burst positions are fractions of the stage (0..1), so callers never measure pixels. */
export type FxHandle = Readonly<{ burst: (e: Emit) => void; clear: () => void }>;

const MAX_PARTICLES = 420;
const MAX_DPR = 2;
const MAX_STEP = 0.05;
export const COIN_ART = '/assets/ui/casino-games/props/coin.webp';

const drift = (a: Ambience, w: number, h: number): Emit => (a.from === 'top'
  ? { kind: a.kind, count: 1, x: Math.random() * w * 1.1, y: -12, angle: 105, spread: 40 }
  : { kind: a.kind, count: 1, x: Math.random() * w, y: h * (0.25 + Math.random() * 0.75) });

/** One transparent canvas over the stage, or `behind` the table so drifting sparkles never cross the cards. It stops drawing when nothing moves, the tab is hidden or motion is off. */
export const FxCanvas = forwardRef<FxHandle, { ambience?: Ambience; behind?: boolean }>(function FxCanvas({ ambience, behind }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const particles = useRef<readonly Particle[]>([]);
  const wake = useRef<() => void>(() => {});

  useImperativeHandle(ref, () => ({
    burst: (e) => {
      const el = canvas.current;
      if (!el || isMotionOff()) return;
      const added = emit({ ...e, x: e.x * el.clientWidth, y: e.y * el.clientHeight });
      particles.current = [...particles.current, ...added].slice(-MAX_PARTICLES);
      wake.current();
    },
    clear: () => { particles.current = []; },
  }), []);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return undefined;
    const coin = new Image();
    coin.src = COIN_ART;
    let frame = 0;
    let last = 0;
    let owed = 0;
    const tick = (now: number) => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
      const dt = Math.min(MAX_STEP, last ? (now - last) / 1000 : 0.016);
      last = now;
      if (ambience && !isMotionOff()) {
        owed += ambience.perSecond * dt;
        if (owed >= 1) { owed -= 1; particles.current = [...particles.current, ...emit(drift(ambience, w, h))]; }
      }
      particles.current = advance(particles.current, dt, h);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      draw(ctx, particles.current, coin);
      const busy = particles.current.length > 0 || (ambience && !isMotionOff());
      if (busy && !document.hidden) frame = requestAnimationFrame(tick);
      else { frame = 0; last = 0; }
    };
    const start = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(tick); };
    wake.current = start;
    document.addEventListener('visibilitychange', start);
    start();
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', start); wake.current = () => {}; };
  }, [ambience]);

  return <canvas ref={canvas} className={'cg-fx' + (behind ? ' is-behind' : '')} aria-hidden="true" />;
});
