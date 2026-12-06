import React, { useId } from 'react';
import { ORNAMENTS, seasonParticles, type OrnamentShape, type ParticleShape, type Season } from '../../lib/season';

// Particle glyphs in a 20x20 box, filled with the particle's colour.
const PARTICLE_PATHS: Record<Exclude<ParticleShape, 'snow'>, string> = {
  confetti: 'M6 2h8v16H6z',
  heart: 'M10 17.5 2.9 10.6A4.3 4.3 0 0 1 10 5a4.3 4.3 0 0 1 7.1 5.6z',
  clover: 'M10 9.5a3.6 3.6 0 1 1 0-5.4 3.6 3.6 0 1 1 5.4 5.4 3.6 3.6 0 1 1-5.4 5.4 3.6 3.6 0 1 1-5.4-5.4A3.6 3.6 0 0 1 10 9.5zm-.6 1.5h1.2l1 7.5H8.4z',
  petal: 'M10 1.5c4.2 3 5.4 9.6 0 17-5.4-7.4-4.2-14 0-17z',
  sparkle: 'M10 0c.8 5.6 3.6 8.6 10 10-6.4 1.4-9.2 4.4-10 10-.8-5.6-3.6-8.6-10-10 6.4-1.4 9.2-4.4 10-10z',
  star: 'M10 1.2l2.6 5.7 6.2.7-4.6 4.2 1.3 6.1L10 14.8l-5.5 3.1 1.3-6.1-4.6-4.2 6.2-.7z',
  leaf: 'M3 17C3 8 8 3 17 3c0 9-5 14-14 14zm0 0 9-9',
};

const ORNAMENT_PATHS: Record<Exclude<OrnamentShape, 'bauble' | 'sun'>, string> = {
  star: PARTICLE_PATHS.star,
  heart: PARTICLE_PATHS.heart,
  clover: PARTICLE_PATHS.clover,
  blossom: 'M10 7.6a2.9 2.9 0 1 1 2.4-4.1 2.9 2.9 0 1 1 3.6 4.5 2.9 2.9 0 1 1-2.2 4.9 2.9 2.9 0 1 1-4.7.6A2.9 2.9 0 1 1 6 7.2a2.9 2.9 0 0 1 4-.4z',
  leaf: PARTICLE_PATHS.leaf,
};

function Ornament({ shape, gold, shine }: { shape: OrnamentShape; gold: string; shine: string }) {
  const fill = `url(#${gold})`;
  if (shape === 'bauble') {
    return (
      <svg viewBox="0 0 20 24" className="season-ornament-art">
        <rect x="7.4" y="0" width="5.2" height="4" rx="1" fill="#c9cfd8" stroke="#3a2a10" strokeWidth=".6" />
        <circle cx="10" cy="14" r="9" fill={fill} stroke="#5a3a0c" strokeWidth=".8" />
        <path d="M2.4 12.5c4.6 2.2 10.6 2.2 15.2 0" stroke="#fff3c4" strokeOpacity=".55" strokeWidth="1" fill="none" />
        <circle cx="6.8" cy="10.4" r="2.4" fill={`url(#${shine})`} />
      </svg>
    );
  }
  if (shape === 'sun') {
    return (
      <svg viewBox="0 0 20 20" className="season-ornament-art">
        <g stroke={fill} strokeWidth="1.8" strokeLinecap="round">
          {Array.from({ length: 8 }, (_, i) => <line key={i} x1="10" y1="1.2" x2="10" y2="4" transform={`rotate(${i * 45} 10 10)`} />)}
        </g>
        <circle cx="10" cy="10" r="5" fill={fill} stroke="#5a3a0c" strokeWidth=".7" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" className="season-ornament-art">
      <path d={ORNAMENT_PATHS[shape]} fill={fill} stroke="#5a3a0c" strokeWidth=".8" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * This month's dressing over the desktop home hero: light particles drifting across it and gold
 * ornaments hanging from its top edge. Decorative only (hidden from screen readers, never takes a
 * click); the particles stop under reduced motion and the ornaments hold still.
 */
export function SeasonalLayer({ season }: { season: Season }) {
  const uid = useId().replace(/:/g, '');
  const gold = `${uid}g`;
  const shine = `${uid}s`;
  const particles = seasonParticles(season);
  return (
    <div className={`season-layer season-${season.key} drift-${season.drift}`} aria-hidden="true" data-season={season.key}>
      <svg width="0" height="0" className="season-defs" focusable="false">
        <defs>
          <linearGradient id={gold} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff6d6" /><stop offset=".45" stopColor="#f3d27a" /><stop offset="1" stopColor="#a8741c" />
          </linearGradient>
          <radialGradient id={shine}>
            <stop offset="0" stopColor="#fff" stopOpacity=".95" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
      </svg>
      <div className="season-particles">
        {particles.map((p, i) => (
          <span
            key={i}
            className="season-particle"
            style={{
              '--x': `${p.x}%`, '--s': `${p.size}px`, '--d': `${p.delay}s`, '--t': `${p.duration}s`,
              '--sway': `${p.sway}px`, '--spin': `${p.spin}deg`, color: p.color,
            } as React.CSSProperties}
          >
            {season.particle !== 'snow' && (
              <svg viewBox="0 0 20 20"><path d={PARTICLE_PATHS[season.particle]} fill="currentColor" stroke={season.particle === 'leaf' ? 'rgba(0,0,0,.35)' : 'none'} strokeWidth=".8" /></svg>
            )}
          </span>
        ))}
      </div>
      <div className="season-ornaments">
        {ORNAMENTS.map((o, i) => (
          <span
            key={i}
            className="season-ornament"
            style={{ '--x': `${o.x}%`, '--drop': `${o.drop}px`, '--o': `${o.size}px`, '--d': `${-i * 0.9}s` } as React.CSSProperties}
          >
            <Ornament shape={season.ornament} gold={gold} shine={shine} />
          </span>
        ))}
      </div>
    </div>
  );
}
