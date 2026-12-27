// Particles for the casino stages: coins and sparks for wins, petals and fireflies for atmosphere.

export type ParticleKind = 'coin' | 'spark' | 'confetti' | 'petal' | 'leaf' | 'firefly' | 'ember' | 'star' | 'dust';
export type Particle = Readonly<{
  kind: ParticleKind; x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; spin: number; turn: number; color: string;
}>;

type Physics = Readonly<{ gravity: number; drag: number; sway: number; life: readonly [number, number]; size: readonly [number, number]; speed: readonly [number, number] }>;

const PHYSICS: Readonly<Record<ParticleKind, Physics>> = Object.freeze({
  coin: { gravity: 1150, drag: 0.4, sway: 0, life: [1.5, 2.4], size: [13, 24], speed: [320, 860] },
  spark: { gravity: 420, drag: 1.6, sway: 0, life: [0.5, 1.1], size: [1.5, 3.5], speed: [120, 560] },
  confetti: { gravity: 340, drag: 1.5, sway: 40, life: [1.8, 3.2], size: [6, 11], speed: [220, 720] },
  petal: { gravity: 9, drag: 0.1, sway: 26, life: [7, 13], size: [6, 12], speed: [12, 34] },
  leaf: { gravity: 12, drag: 0.1, sway: 34, life: [6, 12], size: [7, 13], speed: [12, 34] },
  firefly: { gravity: -2, drag: 0.2, sway: 18, life: [3, 7], size: [1.5, 3], speed: [4, 16] },
  ember: { gravity: -26, drag: 0.2, sway: 14, life: [2, 5], size: [1.2, 2.8], speed: [8, 30] },
  star: { gravity: 0, drag: 0.8, sway: 0, life: [0.7, 1.5], size: [5, 12], speed: [60, 320] },
  dust: { gravity: -3, drag: 0.1, sway: 8, life: [5, 10], size: [0.8, 1.9], speed: [2, 10] },
});

const PALETTE: Readonly<Record<ParticleKind, readonly string[]>> = Object.freeze({
  coin: ['#ffd76a'], spark: ['#fff3c4', '#ffd76a', '#ffae3d'], confetti: ['#ff5c8a', '#ffd76a', '#5ce1e6', '#a78bfa', '#7ee787'],
  petal: ['#ffc4d8', '#ff9dc0', '#ffe1ea'], leaf: ['#6fcf6a', '#3f9d56', '#b7d95a'], firefly: ['#f7ff9e', '#c9ff8a'],
  ember: ['#ffb454', '#ff7a3c'], star: ['#fffbe0', '#ffe08a'], dust: ['#ffe9bd'],
});

const between = ([low, high]: readonly [number, number], r: number): number => low + (high - low) * r;

export type Emit = Readonly<{ kind: ParticleKind; x: number; y: number; count: number; angle?: number; spread?: number; power?: number; colors?: readonly string[] }>;

/** `angle` in degrees, 0 = right, -90 = up; `spread` is the full fan width. */
export function emit({ kind, x, y, count, angle = -90, spread = 360, power = 1, colors }: Emit, random: () => number = Math.random): readonly Particle[] {
  const p = PHYSICS[kind];
  const palette = colors ?? PALETTE[kind];
  return Array.from({ length: count }, () => {
    const a = ((angle + (random() - 0.5) * spread) * Math.PI) / 180;
    const speed = between(p.speed, random()) * power;
    return {
      kind, x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, age: 0, life: between(p.life, random()),
      size: between(p.size, random()), spin: (random() - 0.5) * 9, turn: random() * Math.PI * 2, color: palette[Math.floor(random() * palette.length)],
    };
  });
}

/** One simulation step; finished particles and those that fell out of the frame are dropped. */
export function advance(list: readonly Particle[], dt: number, height: number): readonly Particle[] {
  return list.flatMap((q) => {
    const age = q.age + dt;
    if (age >= q.life || q.y > height + 40) return [];
    const p = PHYSICS[q.kind];
    const keep = Math.exp(-p.drag * dt);
    const vx = q.vx * keep;
    const vy = (q.vy + p.gravity * dt) * keep;
    const sway = p.sway ? Math.sin(q.turn + age * 1.7) * p.sway : 0;
    return [{ ...q, age, vx, vy, x: q.x + (vx + sway) * dt, y: q.y + vy * dt }];
  });
}

const fade = (q: Particle): number => Math.min(1, (q.age / q.life) * 8, ((q.life - q.age) / q.life) * 3);

function shape(ctx: CanvasRenderingContext2D, q: Particle) {
  const s = q.size;
  ctx.beginPath();
  if (q.kind === 'petal' || q.kind === 'leaf') {
    ctx.moveTo(0, -s);
    ctx.quadraticCurveTo(s * 0.8, -s * 0.1, 0, s);
    ctx.quadraticCurveTo(-s * 0.8, -s * 0.1, 0, -s);
  } else if (q.kind === 'star') {
    for (let i = 0; i < 8; i++) {
      const r = i % 2 ? s * 0.24 : s;
      ctx.lineTo(Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r);
    }
  } else if (q.kind === 'confetti') ctx.rect(-s / 2, -s / 3, s, s * 0.66);
  else ctx.arc(0, 0, s, 0, Math.PI * 2);
  ctx.fill();
}

const GLOWING: ReadonlySet<ParticleKind> = new Set(['spark', 'firefly', 'ember', 'star', 'dust']);

export function draw(ctx: CanvasRenderingContext2D, list: readonly Particle[], coin: HTMLImageElement | null) {
  for (const q of list) {
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.globalAlpha = Math.max(0, fade(q));
    if (q.kind === 'coin' && coin?.complete && coin.naturalWidth) {
      ctx.rotate(q.turn * 0.2);
      ctx.scale(Math.max(0.12, Math.abs(Math.cos(q.turn + q.age * (6 + Math.abs(q.spin))))), 1);
      ctx.drawImage(coin, -q.size, -q.size, q.size * 2, q.size * 2);
    } else {
      ctx.rotate(q.turn + q.spin * q.age);
      if (q.kind === 'confetti') ctx.scale(1, Math.cos(q.age * 7 + q.turn));
      ctx.fillStyle = q.color;
      if (GLOWING.has(q.kind)) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.shadowColor = q.color;
        ctx.shadowBlur = q.size * 3;
      }
      shape(ctx, q);
    }
    ctx.restore();
  }
}
