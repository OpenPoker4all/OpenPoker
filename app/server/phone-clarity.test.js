import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
const css = () => read('phone-clarity.css');

/** Every declaration of `property` in the sheet, once per selector in the rule's selector list. */
function declarations(sheet, property) {
  const found = [];
  const body = sheet.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selectors, block] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const [, value] of block.matchAll(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'g'))) {
      for (const selector of selectors.split(/,(?![^(]*\))/)) found.push({ selector: selector.trim(), value: value.trim() });
    }
  }
  return found;
}

test('the phone clarity sheet loads last, after the colour pass', () => {
  const imports = [...read('main.tsx').matchAll(/^import '\.\/([^']+\.css)';$/gm)].map((m) => m[1]);
  assert.equal(imports.at(-1), 'phone-clarity.css');
  assert.equal(imports.at(-2), 'brand-colors.css');
});

test('it only applies on phones', () => {
  const body = css().replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.match(body, /^@media \(max-width: 760px\) \{/);
  assert.equal(body.match(/@media/g).length, 1, 'one phone block, nothing outside it');
});

test('the top bar and bottom menu are solid, not frosted glass', () => {
  const sheet = css();
  for (const bar of ['.p-topbar', '.mobile-nav']) {
    const rule = declarations(sheet, 'backdrop-filter').find((d) => d.selector.endsWith(bar));
    assert.ok(rule, `${bar} sets backdrop-filter`);
    assert.equal(rule.value, 'none');
    const fill = declarations(sheet, 'background').find((d) => d.selector.endsWith(bar));
    assert.match(fill.value, /^#[0-9a-f]{6}$/i, `${bar} has an opaque fill`);
  }
});

test('no shadow it sets can spread haze: only insets and crisp rings', () => {
  const shadows = declarations(css(), 'box-shadow');
  assert.ok(shadows.length >= 10, 'the sheet replaces the smoky shadows');
  for (const { selector, value } of shadows) {
    if (value === 'none') continue;
    for (const layer of value.split(/,(?![^(]*\))/)) {
      const lengths = layer.replace(/rgba?\([^)]*\)|var\([^)]*\)/g, '').match(/-?\d*\.?\d+px|\b0\b/g) || [];
      const blur = parseFloat(lengths[2] || '0');
      assert.ok(layer.includes('inset') || blur === 0, `${selector}: "${layer.trim()}" blurs ${blur}px`);
    }
  }
});

test('glows and pulses that smear text and cards are switched off', () => {
  const sheet = css();
  for (const selector of ['.p-jump-go', '.me-row', '.me-title.banner-gold']) {
    assert.ok(declarations(sheet, 'animation').some((d) => d.selector.endsWith(selector) && d.value === 'none'), `${selector} stops animating`);
  }
  for (const selector of ['.p-wallet b', '.mobile-nav-item.on .mobile-nav-label', '.me-row .me-clock strong']) {
    assert.ok(declarations(sheet, 'text-shadow').some((d) => d.selector.endsWith(selector) && d.value === 'none'), `${selector} loses its glow`);
  }
});

test('home artwork is shown at full brightness above a solid caption', () => {
  const sheet = css();
  assert.ok(declarations(sheet, 'content').some((d) => d.selector.endsWith('.p-rail-art::before') && d.value === 'none'));
  const caption = declarations(sheet, 'backdrop-filter').find((d) => d.selector.endsWith('.p-rail-copy'));
  assert.equal(caption?.value, 'none');
});

test('event title labels are outlined, never filled', () => {
  const sheet = css();
  for (const tone of ['gold', 'red']) {
    const fill = declarations(sheet, 'background').find((d) => d.selector.endsWith(`.me-title.banner-${tone}`));
    assert.match(fill?.value || '', /^rgba\(\d+, \d+, \d+, \.\d+\)$/, `${tone} label is a faint tint, not a gradient`);
    assert.ok(declarations(sheet, 'border').some((d) => d.selector.endsWith(`.me-title.banner-${tone}`)), `${tone} label has an edge`);
  }
});

test('row actions inside cards are painted red on Samsung like every main action', () => {
  const painter = read('components/autoSurfaces.ts');
  for (const part of ['.mc-pill', '.p-jump-go']) {
    assert.ok(painter.includes(`'${part}'`) || painter.includes(part), `the painter watches ${part}`);
  }
  const brand = read('brand-colors.css');
  const red = brand.slice(brand.indexOf('/* Main action: red pill. */'), brand.indexOf('--op-fill: red;'));
  assert.match(red, /\.mc-row \.mc-pill/);
  assert.match(red, /\.phome \.p-jump-go/);
});

test('small marks keep their colour: the live dot is a ring and row arrows are gold rings', () => {
  const sheet = css();
  const dot = declarations(sheet, 'border').find((d) => d.selector.endsWith('.p-live-dot'));
  assert.match(dot?.value || '', /solid #ff4d5e/, 'the live dot is drawn by its border, which the night filter keeps red');
  assert.ok(declarations(sheet, 'animation').some((d) => d.selector.endsWith('.p-live-dot') && d.value === 'none'));
  const arrow = declarations(sheet, 'border').find((d) => d.selector.endsWith('.p-table i'));
  assert.match(arrow?.value || '', /var\(--brand-gold-edge\)/);
});

test('secondary text is light enough to read on the phone', () => {
  const sheet = css();
  for (const selector of ['.phome .p-table small', '.mobile-nav-label', '.mc-hero em', '.slots-ticker-empty']) {
    const rule = declarations(sheet, 'color').find((d) => d.selector.endsWith(selector));
    assert.ok(rule, `${selector} sets a colour`);
    const [r, g, b] = rule.value.match(/[0-9a-f]{2}/gi).map((hex) => parseInt(hex, 16));
    assert.ok((r + g + b) / 3 >= 190, `${selector} ${rule.value} is bright enough`);
  }
});

test('the stuck Tournaments header overlaps the top bar edge so no rows show through the seam', () => {
  const sheet = css();
  assert.ok(declarations(sheet, 'top').some((d) => d.selector.endsWith('.me-sticky') && d.value === '-1px'));
  assert.ok(declarations(sheet, 'border-top').some((d) => d.selector.endsWith('.me-sticky') && /^1px solid #0b0b0c$/.test(d.value)));
});
