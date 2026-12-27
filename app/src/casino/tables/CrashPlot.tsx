import React, { useEffect, useRef } from 'react';
import { isMotionOff } from '../../lib/motion';
import { elapsedFor, multiplierText, pointAt, viewFor } from '../logic/crash';

export type Flight = Readonly<{ phase: 'idle' | 'live' | 'cashed' | 'crashed'; /** performance.now() when the rocket left. */ from: number; /** The server's exact multiplier once the round is over. */ final: number | null }>;

const PAD = { left: 52, right: 74, top: 96, bottom: 34 };
const CURVE_STEPS = 60;
const PROPS = '/assets/ui/casino-games/props';
const image = (name: string) => { const i = new Image(); i.src = `${PROPS}/${name}.webp`; return i; };

function grid(ctx: CanvasRenderingContext2D, w: number, h: number, top: number, seconds: number) {
  ctx.font = '600 12px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.72)'; ctx.strokeStyle = 'rgba(255,255,255,.1)'; ctx.lineWidth = 1;
  const plotH = h - PAD.top - PAD.bottom;
  for (let i = 0; i <= 4; i++) {
    const y = h - PAD.bottom - (plotH * i) / 4;
    ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(w - 14, y); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillText(`${(1 + ((top - 1) * i) / 4).toFixed(top > 12 ? 0 : 1)}×`, PAD.left - 8, y + 4);
  }
  ctx.textAlign = 'center';
  for (let i = 1; i <= 4; i++) ctx.fillText(`${((seconds * i) / 4).toFixed(0)}s`, PAD.left + ((w - PAD.left - PAD.right) * i) / 4, h - 10);
}

/** The flight: a curve that climbs with the multiplier and a rocket at its tip. */
export function CrashPlot({ flight }: { flight: Flight }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef(flight);
  current.current = flight;
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return undefined;
    const rocket = image('rocket');
    const blast = image('explosion');
    let frame = 0;
    let endedAt = 0;
    const tick = (now: number) => {
      const f = current.current;
      const w = el.clientWidth;
      const h = el.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const ms = f.phase === 'idle' ? 0 : f.final !== null ? elapsedFor(f.final) : Math.max(0, now - f.from);
      const view = viewFor(ms);
      grid(ctx, w, h, view.top, view.seconds);
      const at = (t: number) => { const p = pointAt(t, view); return [PAD.left + p.x * (w - PAD.left - PAD.right), h - PAD.bottom - p.y * (h - PAD.top - PAD.bottom)] as const; };
      const [x, y] = at(ms);
      const crashed = f.phase === 'crashed';
      const color = crashed ? '#ff5a4a' : f.phase === 'cashed' ? '#6df0a4' : '#ffb35c';
      if (ms > 0) {
        const points = Array.from({ length: CURVE_STEPS + 1 }, (_, i) => at((ms * i) / CURVE_STEPS));
        const fill = ctx.createLinearGradient(0, y, 0, h - PAD.bottom);
        fill.addColorStop(0, `${color}88`); fill.addColorStop(1, `${color}08`);
        ctx.beginPath(); ctx.moveTo(PAD.left, h - PAD.bottom); points.forEach((p) => ctx.lineTo(p[0], p[1])); ctx.lineTo(x, h - PAD.bottom); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
        ctx.beginPath(); points.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.shadowColor = color; ctx.shadowBlur = 18; ctx.stroke(); ctx.shadowBlur = 0;
      }
      if (f.final === null) endedAt = 0; else if (!endedAt) endedAt = now;
      const size = Math.min(118, w * 0.2);
      const since = endedAt ? (now - endedAt) / 1000 : 0;
      if (crashed) {
        const grow = isMotionOff() ? 1 : Math.min(1, since * 5);
        ctx.globalAlpha = isMotionOff() ? 1 : Math.max(0, 1 - since * 0.7);
        const s = size * (0.7 + grow * 1.1);
        if (blast.complete) ctx.drawImage(blast, x - s / 2, y - s / 2, s, s);
        ctx.globalAlpha = 1;
      } else if (rocket.complete) {
        // A cashed-out rocket flies on out of the frame while the prize is paid.
        const away = f.phase === 'cashed' && !isMotionOff() ? since * since * 900 : 0;
        const [px, py] = at(Math.max(0, ms - 60));
        const slope = ms > 0 ? Math.atan2(y - py, x - px) : -Math.PI / 4;
        const shake = f.phase === 'live' && !isMotionOff() ? Math.sin(now / 24) * 1.3 : 0;
        ctx.save();
        ctx.translate(x + away * 0.7, y - away + shake);
        ctx.rotate(slope + Math.PI / 4); // the art points up and to the right
        ctx.drawImage(rocket, -size * 0.42, -size * 0.58, size, size);
        ctx.restore();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas ref={canvas} className="cg-plot" aria-hidden="true" />;
}

/** The live multiplier, written straight to the page every frame. */
export function LiveMultiplier({ flight }: { flight: Flight }) {
  const el = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame = 0;
    const tick = (now: number) => {
      const ms = flight.phase === 'idle' ? 0 : now - flight.from;
      if (el.current) el.current.textContent = multiplierText(flight.final, ms);
      if (flight.phase === 'live') frame = requestAnimationFrame(tick);
    };
    tick(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [flight]);
  return <b ref={el} className={`cg-mult is-${flight.phase}`} />;
}
