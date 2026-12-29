import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');

/** The rules inside every `@media(max-width:620px)` block of the Organizers sheet, comments removed. */
function phoneRules() {
  const sheet = read('organizers.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  for (const start of [...sheet.matchAll(/@media\s*\(max-width:\s*620px\)\s*\{/g)].map((m) => m.index + m[0].length)) {
    let depth = 1, at = start;
    while (depth && at < sheet.length) depth += sheet[at] === '{' ? 1 : sheet[at] === '}' ? -1 : 0, at++;
    for (const [, selectors, block] of sheet.slice(start, at - 1).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      rules.push({ selectors: selectors.split(',').map((s) => s.trim()), block });
    }
  }
  return rules;
}

test('on a phone the Organizers intro shows its whole sentence', () => {
  // Cut to two lines, the sentence stopped mid-way ("...without confusing game chips with…").
  const intro = phoneRules().filter((rule) => rule.selectors.includes('.org-hero p'));
  assert.ok(intro.length, 'the phone sheet styles the intro');
  for (const { block } of intro) {
    assert.doesNotMatch(block, /line-clamp/, 'no line clamp');
    assert.doesNotMatch(block, /overflow\s*:\s*hidden/, 'nothing hidden');
  }
  assert.match(read('pages/Organizers.tsx'), /request entry without confusing game chips with real money\.<\/p>/);
});

test('the page buttons under the club list show only when there is a second page', () => {
  const page = read('pages/Organizers.tsx');
  const nav = page.match(/\{([^{}]*)\s*&&\s*<nav className="org-toolbar org-pager" aria-label="Organizer pages">/);
  assert.ok(nav, 'the pager is conditional and has its own class');
  assert.equal(nav[1].trim(), '(offset > 0 || offset + clubs.length < total)');
});

test('on a phone the page buttons sit in one row, not stacked like the search controls', () => {
  const rules = phoneRules();
  const column = rules.findIndex((rule) => rule.selectors.includes('.org-toolbar') && /flex-direction\s*:\s*column/.test(rule.block));
  const pager = rules.findIndex((rule) => rule.selectors.includes('.org-toolbar.org-pager'));
  assert.ok(column >= 0, 'the search toolbar still stacks on phones');
  assert.ok(pager > column, 'the pager rule comes after the toolbar rule');
  assert.match(rules[pager].block, /flex-direction\s*:\s*row/);
  assert.match(rules[pager].block, /align-items\s*:\s*center/);
});
