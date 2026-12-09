import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { desktopHeroSlides, slideAt } from '../src/lib/desktopHero.ts';

const slides = desktopHeroSlides({ month: 'December', ends: 'Ends in 25 days', jackpot: '$1,990,268.60' });

test('the desktop hero carries six campaigns with live words', () => {
  assert.equal(slides.length, 6);
  assert.deepEqual(slides[0].title, ['December', 'Chip Rush']);
  assert.equal(slides[0].chip, 'Ends in 25 days');
  assert.deepEqual(slides.find((s) => s.key === 'bad-beat').title, ['$1,990,268.60']);
  assert.equal(new Set(slides.map((s) => s.key)).size, slides.length, 'keys are unique');
});

test('every slide points somewhere real and uses art that exists', () => {
  for (const s of slides) {
    assert.ok(existsSync(new URL(`../public${s.art}`, import.meta.url)), `${s.art} exists`);
    assert.ok('tab' in s.target || 'route' in s.target);
    assert.ok(s.cta && s.sub && s.kicker);
    if (s.fit === 'contain') assert.match(s.bg || '', /^#[0-9a-f]{6}$/i);
  }
  assert.ok(!slides.some((s) => 'tab' in s.target && s.target.tab === 'battle'), 'no slide sends players to an unavailable game');
});

test('slideAt rounds to the nearest slide and stays in range', () => {
  assert.equal(slideAt(0, 1000, 6), 0);
  assert.equal(slideAt(1490, 1000, 6), 1);
  assert.equal(slideAt(1510, 1000, 6), 2);
  assert.equal(slideAt(99999, 1000, 6), 5);
  assert.equal(slideAt(-50, 1000, 6), 0);
  assert.equal(slideAt(500, 0, 6), 0);
  assert.equal(slideAt(500, 1000, 0), 0);
});

test('the home feed draws the carousel, not the single banner', () => {
  const feed = readFileSync(new URL('../src/components/home/HomeFeed.tsx', import.meta.url), 'utf8');
  assert.match(feed, /<HeroCarousel /);
  const hero = readFileSync(new URL('../src/components/home/HeroCarousel.tsx', import.meta.url), 'utf8');
  assert.match(hero, /prefers-reduced-motion: reduce/);
  assert.match(hero, /ArrowRight/);
  assert.match(hero, /visibilityState/);
});

test('hover and focus hold the carousel separately; focus lets go only when it leaves the carousel', () => {
  const src = readFileSync(new URL('../src/components/home/HeroCarousel.tsx', import.meta.url), 'utf8');
  assert.match(src, /if \(hovered\.current \|\| focused\.current \|\| document\.visibilityState !== 'visible'\) return;/);
  assert.match(src, /onMouseLeave=\{\(\) => \{ hovered\.current = false; \}\}/);
  assert.match(src, /if \(!e\.currentTarget\.contains\(e\.relatedTarget as Node \| null\)\) focused\.current = false;/);
  assert.doesNotMatch(src, /held\.current/);
});
