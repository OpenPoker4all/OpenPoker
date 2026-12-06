// Seasonal layer over the desktop home hero: the date picks the month's set, December is snow and
// baubles, particles are fixed (same on every load) and the layer is decorative and motion-safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ORNAMENTS, PARTICLE_COUNT, SEASONS, seasonFor, seasonParticles } from '../src/lib/season.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('every month has its own set and December is snow with baubles', () => {
  assert.equal(SEASONS.length, 12);
  assert.equal(new Set(SEASONS.map((s) => s.key)).size, 12);
  const dec = seasonFor(new Date(2026, 11, 6));
  assert.equal(dec.particle, 'snow');
  assert.equal(dec.ornament, 'bauble');
  assert.equal(dec.drift, 'fall');
  assert.equal(seasonFor(new Date(2027, 0, 1)).key, 'new-year');
  assert.equal(seasonFor(new Date(2026, 1, 14)).particle, 'heart');
  for (const s of SEASONS) assert.ok(s.colors.length >= 2 && s.colors.every((c) => /^#[0-9a-f]{6}$/i.test(c)), s.key);
});

test('particles are fixed, spread across the hero and start mid-fall', () => {
  for (const season of SEASONS) {
    const a = seasonParticles(season);
    assert.deepEqual(a, seasonParticles(season), 'same every time');
    assert.equal(a.length, PARTICLE_COUNT);
    for (const p of a) {
      assert.ok(p.x >= 0 && p.x < 100);
      assert.ok(p.delay <= 0 && -p.delay < p.duration);
      assert.ok(p.size > 0 && p.duration > 0);
      assert.ok(season.colors.includes(p.color));
    }
    assert.ok(new Set(a.map((p) => Math.floor(p.x / 10))).size >= 8, `${season.key} covers the width`);
  }
});

test('ornaments hang right of the headline', () => {
  for (const o of ORNAMENTS) assert.ok(o.x >= 60 && o.x < 95 && o.drop > 0 && o.size > 0);
});

test('the layer is wired into the hero, decorative, and still under reduced motion', () => {
  const layer = read('../src/components/home/SeasonalLayer.tsx');
  const carousel = read('../src/components/home/HeroCarousel.tsx');
  const feed = read('../src/components/home/HomeFeed.tsx');
  const css = read('../src/desktop-home-season.css');
  const main = read('../src/main.tsx');
  assert.match(layer, /aria-hidden="true"/);
  assert.match(layer, /useId\(\)/);
  assert.match(carousel, /\{season && <SeasonalLayer season=\{season\} \/>\}/);
  assert.match(feed, /season=\{seasonFor\(new Date\(\)\)\}/);
  assert.match(main, /import '\.\/desktop-home-hero-carousel\.css';\nimport '\.\/desktop-home-season\.css';/);
  assert.match(css, /pointer-events: none/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{[\s\S]*\.season-particles \{ display: none; \}[\s\S]*\.season-ornament \{ animation: none; \}/);
  assert.match(css, /^\.season-layer \{ display: none; \}/m);
});
