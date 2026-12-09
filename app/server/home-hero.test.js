// Home hero 4a: wordless art, so the headline must be live text and the art must exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

test('home hero uses the wordless webp art with a live headline', () => {
  // The hero is now the first campaign of the desktop carousel (lib/desktopHero.ts).
  const slides = fs.readFileSync(path.join(root, 'src/lib/desktopHero.ts'), 'utf8');
  const carousel = fs.readFileSync(path.join(root, 'src/components/home/HeroCarousel.tsx'), 'utf8');
  assert.match(slides, /hero-november\.webp/);
  assert.match(carousel, /className="hf-hero-copy"/);
  assert.match(slides, /Chip Rush/);
  assert.ok(fs.existsSync(path.join(root, 'public/assets/ui/creatives/hero-november.webp')));
});
