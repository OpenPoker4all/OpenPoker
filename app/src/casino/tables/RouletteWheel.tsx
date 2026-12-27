import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { isMotionOff } from '../../lib/motion';
import { pockets, step } from '../../lib/rouletteWheel';
import { casinoSound } from '../audio/casinoSound';
import { SPIN_MS, colorOf, spinFrame, type BallFrame } from '../logic/roulette';

export type WheelHandle = Readonly<{ spin: (result: number) => Promise<void> }>;

const SIZE = 720;
const MID = SIZE / 2;
const RAD = Math.PI / 180;
const BALL_RIM = 0.845; // of the wheel radius: the track the ball runs on
const FILL = Object.freeze({ green: '#0f8a56', red: '#c3202f', black: '#17131a' });
const IDLE_SPEED = 5; // degrees a second

function metal(ctx: CanvasRenderingContext2D, r: number, stops: readonly string[]) {
  const g = ctx.createLinearGradient(MID - r, MID - r, MID + r, MID + r);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(MID, MID, r, 0, Math.PI * 2); ctx.fill();
}

/** The fixed bowl: polished wood, brass rim, ball track and deflectors. */
function drawBowl(ctx: CanvasRenderingContext2D) {
  metal(ctx, MID - 4, ['#7c3f1c', '#2c1208', '#8a4a22', '#33160a']);
  metal(ctx, MID * 0.91, ['#fff0bd', '#a86f22', '#ffe49a', '#7b4a12']);
  metal(ctx, MID * 0.892, ['#3a1b0d', '#140804', '#3d1c0c']);
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.translate(MID, MID); ctx.rotate(i * 45 * RAD + 0.2); ctx.translate(0, -MID * 0.785);
    ctx.fillStyle = '#f4d488'; ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(5, 0); ctx.lineTo(0, 11); ctx.lineTo(-5, 0); ctx.fill();
    ctx.restore();
  }
}

function sector(ctx: CanvasRenderingContext2D, index: number, outer: number, inner: number) {
  const a = (index - 0.5) * step * RAD - Math.PI / 2;
  const b = a + step * RAD;
  ctx.beginPath(); ctx.arc(MID, MID, outer, a, b); ctx.arc(MID, MID, inner, b, a, true); ctx.closePath();
}

/** The turning head: numbers, pockets, cone and turret. */
function drawHead(ctx: CanvasRenderingContext2D) {
  metal(ctx, MID * 0.745, ['#ffe9ab', '#8a5a18', '#ffdf8e']);
  pockets.forEach((n, i) => {
    const color = FILL[colorOf(n)];
    sector(ctx, i, MID * 0.73, MID * 0.6); ctx.fillStyle = color; ctx.fill();
    sector(ctx, i, MID * 0.6, MID * 0.475); ctx.fillStyle = color; ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.36)'; ctx.fill();
    ctx.strokeStyle = '#e9c676'; ctx.lineWidth = 2.2;
    sector(ctx, i, MID * 0.73, MID * 0.475); ctx.stroke();
    ctx.save();
    ctx.translate(MID, MID); ctx.rotate(i * step * RAD); ctx.translate(0, -MID * 0.664);
    ctx.fillStyle = '#fff'; ctx.font = '800 27px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(n), 0, 1);
    ctx.restore();
  });
  metal(ctx, MID * 0.475, ['#ffe7a3', '#9a641c', '#ffdf8e']);
  metal(ctx, MID * 0.455, ['#6d3517', '#2a1107', '#6b3315']);
  for (let i = 0; i < 4; i++) {
    ctx.save(); ctx.translate(MID, MID); ctx.rotate((i * Math.PI) / 2);
    const g = ctx.createLinearGradient(-9, 0, 9, 0); g.addColorStop(0, '#8f5d1b'); g.addColorStop(0.5, '#fff0bd'); g.addColorStop(1, '#8f5d1b');
    ctx.fillStyle = g; ctx.fillRect(-8, -MID * 0.3, 16, MID * 0.3);
    ctx.beginPath(); ctx.arc(0, -MID * 0.3, 15, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  metal(ctx, MID * 0.13, ['#fff6d5', '#b27a26', '#ffe6a0', '#85540f']);
  metal(ctx, MID * 0.06, ['#fffbe8', '#d29b3e']);
}

function layer(draw: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = SIZE; c.height = SIZE;
  const ctx = c.getContext('2d');
  if (ctx) draw(ctx);
  return c;
}

function drawBall(ctx: CanvasRenderingContext2D, f: BallFrame) {
  const r = MID * BALL_RIM * f.radius;
  const a = (f.ball - 90) * RAD;
  const x = MID + Math.cos(a) * r;
  const y = MID + Math.sin(a) * r;
  ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(x + 5, y + 8, 12, 0, Math.PI * 2); ctx.fill();
  const g = ctx.createRadialGradient(x - 4, y - 5, 1, x, y, 13);
  g.addColorStop(0, '#fff'); g.addColorStop(0.55, '#e6e3dc'); g.addColorStop(1, '#8d8a86');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 12.5, 0, Math.PI * 2); ctx.fill();
}

/** A single-zero wheel. It turns slowly at rest and, on a spin, runs the ball into the pocket the server drew. */
export const RouletteWheel = forwardRef<WheelHandle>(function RouletteWheel(_, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const angle = useRef(0);
  const resting = useRef<number | null>(null);
  const spin = useRef<{ result: number; from: number; began: number; done: () => void } | null>(null);

  useImperativeHandle(ref, () => ({
    spin: (result) => new Promise((done) => {
      // On a phone the felt is longer than the screen, so the wheel comes back into view.
      canvas.current?.scrollIntoView({ block: 'nearest', behavior: isMotionOff() ? 'auto' : 'smooth' });
      if (isMotionOff()) { resting.current = result; done(); return; }
      resting.current = null;
      spin.current = { result, from: angle.current, began: performance.now(), done };
    }),
  }), []);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return undefined;
    const bowl = layer(drawBowl);
    const head = layer(drawHead);
    let frame = 0;
    let last = performance.now();
    let crossed = 0;
    const paint = (f: BallFrame | null) => {
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.drawImage(bowl, 0, 0);
      ctx.save(); ctx.translate(MID, MID); ctx.rotate(angle.current * RAD); ctx.drawImage(head, -MID, -MID); ctx.restore();
      const shine = ctx.createLinearGradient(0, 0, SIZE, SIZE);
      shine.addColorStop(0, 'rgba(255,255,255,.2)'); shine.addColorStop(0.42, 'rgba(255,255,255,0)'); shine.addColorStop(1, 'rgba(0,0,0,.28)');
      ctx.fillStyle = shine; ctx.beginPath(); ctx.arc(MID, MID, MID - 4, 0, Math.PI * 2); ctx.fill();
      if (f) drawBall(ctx, f);
    };
    const tick = (now: number) => {
      const s = spin.current;
      if (s) {
        const progress = Math.min(1, (now - s.began) / SPIN_MS);
        const f = spinFrame(s.result, s.from, progress);
        angle.current = f.wheel;
        // The ball clicks as it rattles over the pockets on its way down.
        const pocket = Math.floor((f.ball - f.wheel) / step);
        if (progress > 0.62 && progress < 0.95 && pocket !== crossed && Math.abs(pocket - crossed) > 0) casinoSound.play('ball-tick', { volume: 0.5, rate: 0.9 + Math.random() * 0.25 });
        crossed = pocket;
        paint(f);
        if (progress >= 1) { spin.current = null; resting.current = s.result; angle.current %= 360; s.done(); }
      } else {
        if (!isMotionOff()) angle.current = (angle.current + (IDLE_SPEED * Math.min(50, now - last)) / 1000) % 360;
        const n = resting.current;
        paint(n === null ? null : { wheel: angle.current, ball: angle.current + pockets.indexOf(n) * step, radius: 0.66 });
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); spin.current?.done(); };
  }, []);

  return <canvas ref={canvas} width={SIZE} height={SIZE} className="cg-wheel" aria-hidden="true" />;
});
