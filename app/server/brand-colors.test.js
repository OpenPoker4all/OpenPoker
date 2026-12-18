import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const css = read('../src/brand-colors.css');
const main = read('../src/main.tsx');
const painter = read('../src/components/autoSurfaces.ts');

// Samsung Internet's night filter rewrites text darker than about this brightness.
const SAMSUNG_SAFE_TEXT = 210;
const brightness = (hex) => {
  const [r, g, b] = hex.match(/[0-9a-f]{2}/gi).map((part) => parseInt(part, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
};
const token = (name) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];

test('brand colours load after every page skin and start the Samsung painter', () => {
  // Only the phone clarity layer (phone-clarity.css) may load after it.
  const imports = [...main.matchAll(/^import '\.\/([^']+\.css)';$/gm)].map((match) => match[1]);
  assert.deepEqual(imports.slice(-2), ['brand-colors.css', 'phone-clarity.css']);
  assert.match(main, /\);\ninstallAutoSurfaces\(\);\n/);
});

test('every brand fill names its colour for the Samsung painter', () => {
  for (const colour of ['red', 'green', 'orange']) {
    const rule = css.match(new RegExp(`--op-fill: ${colour};[^}]*`))?.[0];
    assert.ok(rule, `${colour} fill rule`);
    assert.match(rule, new RegExp(`background: var\\(--brand-${colour}\\)`));
  }
  assert.match(css, /@property --op-fill \{ syntax: '\*'; inherits: false; \}/);
  assert.doesNotMatch(css, /background: var\(--brand-gold\)/, 'gold is an outline, never a fill');
});

test('brand text colours stay bright enough for Samsung night mode', () => {
  const textColours = [...css.matchAll(/(?<![-\w])color:\s*(#[0-9a-f]{6})/gi)].map((match) => match[1]);
  for (const name of ['brand-text', 'brand-text-soft', 'brand-label', 'brand-gold-text']) textColours.push(token(name));
  assert.ok(textColours.length > 6);
  for (const colour of textColours) {
    assert.ok(brightness(colour) >= SAMSUNG_SAFE_TEXT, `${colour} is ${brightness(colour).toFixed(0)}`);
  }
});

test('a selected gold choice stays visibly different from the quiet choices beside it', () => {
  // Slots bets, Casino table-game picks, My Page claims and the Lobby builder tabs mark the
  // chosen option btn-gold and the others btn-ghost, so the two must never share one look.
  const ruleFor = (selector) => {
    const rule = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(([, selectors]) => selectors.includes(selector));
    assert.ok(rule, `${selector} has a brand rule`);
    return { selectors: rule[1], body: rule[2] };
  };
  const gold = ruleFor('.page .btn-gold');
  const ghost = ruleFor('.page .btn-ghost');
  assert.doesNotMatch(gold.selectors, /\.page \.btn-ghost/, 'selected and quiet choices have separate rules');
  const value = (body, property) => body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`))?.[1].trim();
  for (const property of ['background', 'border', 'color']) {
    assert.notEqual(value(ghost.body, property), value(gold.body, property), `${property} differs`);
  }
  assert.match(value(gold.body, 'border'), /var\(--brand-gold-edge\)/, 'the selected choice keeps the gold outline');
  assert.match(read('../src/pages/Slots.tsx'), /aria-pressed=\{bet === b\}/, 'the chosen Slots bet is announced');
});

test('a table-game pick places a bet at once: gold when last chosen, quiet otherwise, never a toggle', () => {
  const casino = read('../src/pages/Casino.tsx');
  assert.equal((casino.match(/g\.pick === k \? 'btn-gold' : 'btn-ghost'/g) || []).length, 3,
    'Baccarat, Dragon Tiger and Sic Bo picks: the gold outline marks the chosen one, the rest are quiet');
  assert.match(casino, /g\.pick === 'total' \+ t \? 'btn-gold' : 'btn-ghost'/, 'an exact Sic Bo total is marked the same way');
  assert.doesNotMatch(casino, /g\.pick === k \? 'btn-gold' : 'btn-dark'/, 'gold and dark share one outline, so a dark pick looks chosen');
  assert.doesNotMatch(casino, /aria-pressed=\{g\.pick/, 'a bet button is an action, not a toggle');
  assert.match(casino, /const \[pick, setPick\] = useState\(''\);/, 'no pick looks chosen before the player bets');
  assert.equal((casino.match(/<LastBet bet=\{g\.lastBet\}/g) || []).length, 3, 'each table game announces its last bet');
  assert.match(casino, /function LastBet\([^)]*\)[\s\S]{0,400}aria-live="polite"/, 'the last bet is read out when it changes');
  assert.match(casino, /setLastBet\(\(prev\) => \(\{ pick: p, amount: bet, count: \(prev\?\.count \?\? 0\) \+ 1 \}\)\)/,
    'only a placed bet is announced, and each one is numbered');
  assert.match(casino, /`Bet \$\{bet\.count\} placed: \$\{playMoney\(bet\.amount\)\} on \$\{label\}`/,
    'the same bet placed again still changes the text, so it is read out again');
});

test('a disabled gold, dark or quiet button fades like a disabled main action', () => {
  // SPIN while the reels turn, and a rebuy or add-on choice that cannot be taken, must not look tappable.
  const disabledRules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, selectors]) => selectors.includes(':disabled'));
  for (const selector of ['.page .btn-gold', '.page .btn-dark', '.page .btn-ghost']) {
    const rule = disabledRules.find(([, selectors]) => selectors.includes(selector));
    assert.ok(rule, `${selector} has a disabled rule`);
    const opacity = Number(rule[2].match(/opacity:\s*([\d.]+)/)?.[1]);
    assert.ok(opacity > 0 && opacity < 1, `${selector} fades when disabled (opacity ${opacity})`);
  }
});

test('the Samsung painter only adds canvases to marked brand fills', () => {
  assert.match(painter, /getPropertyValue\('--op-fill'\)/);
  assert.match(painter, /if \(!samsungPaintEnabled \|\| !root\) return;/);
  assert.match(painter, /if \(canvas\.dataset\.fill === fill\) return;/, 'unchanged fills are not repainted');
  assert.match(painter, /existing\?\.remove\(\);/, 'a control that loses its fill loses its canvas');
  assert.match(painter, /if \(style\.position === 'static'\) \(control as HTMLElement\)\.dataset\.opSurface = 'static';/);
  assert.match(painter, /canvas\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(painter, /droppedSurface\(record\.removedNodes\)/);
});

test('Club request and paid entry buttons carry their meaning', () => {
  const organizers = read('../src/pages/Organizers.tsx');
  assert.match(organizers, /className="org-approve" disabled=\{Boolean\(busy\)\} onClick=\{\(\) => void act\(`approve:/);
  assert.match(organizers, /className="org-reject" disabled=\{Boolean\(busy\)\} onClick=\{\(\) => void act\(`reject:/);
  assert.equal(organizers.match(/className="org-primary org-pay"/g)?.length, 2);
  assert.match(css, /\.org-requests \.org-approve/);
  assert.match(css, /\.org-primary\.org-pay \{\n  --op-fill: orange;/);
});

test('table empty states span their columns', () => {
  assert.match(css, /td\.empty-state \{ display: table-cell;/);
});

test('on phones Approve and Reject share their row equally', () => {
  assert.match(css, /@media \(max-width: 620px\) \{\n  :not\(#_\) :is\(\.org-page, \.org-modal\) \.org-requests article \{ display: flex; flex-wrap: wrap;/);
  assert.match(css, /\.org-requests article > button \{ flex: 1 1 0; min-height: 44px; \}/);
});

test('payments outrank the red main-action list', () => {
  assert.match(css, /:not\(#_\):not\(#_\) :is\(\.org-page, \.org-modal\) \.org-primary\.org-pay \{/);
});

test('painted controls keep their own positioning and white labels stay readable', () => {
  assert.match(css, /\[data-op-surface="static"\]:has\(> canvas\.op-auto-surface\) \{ position: relative; \}/);
  assert.doesNotMatch(css, /:has\(> canvas\.op-auto-surface\) \{ isolation: isolate; position: relative; \}/);
  // White on each middle stop must reach 4.5:1.
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const name of ['red', 'green', 'orange']) {
    const middle = css.match(new RegExp(`--brand-${name}: linear-gradient\\(180deg, #[0-9a-f]{6} 0%, (#[0-9a-f]{6}) 48%`))?.[1];
    assert.ok(middle, `${name} has a middle stop`);
    assert.ok(1.05 / (luminance(middle) + 0.05) >= 4.5, `${name} middle ${middle} keeps white text readable`);
  }
});

test('the colour smoke cleans up a sandbox that is still starting when it is stopped', () => {
  const smoke = read('../tools/brand-surface-browser-smoke.mjs');
  const starting = smoke.indexOf('const starting = startSandbox({ signal: stopping.signal });');
  assert.ok(starting > 0, 'startup is kept as a promise and can be stopped');
  assert.ok(starting < smoke.indexOf("process.once(signal"), 'before any signal can arrive');
  assert.match(smoke, /process\.once\(signal, \(\) => \{\s*stopping\.abort\(\);\s*void cleanup\(\)/, 'a signal stops the backend at once, before the slower cleanup');
  assert.match(smoke, /const started = await starting\.catch\(\(\) => null\);\s*await started\?\.close\(\);/, 'cleanup waits for startup, then closes it');
});
