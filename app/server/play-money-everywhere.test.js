// Play Money never carries a "$". The 2026-12-06 check of the train build still showed
// "Call $20.00", "$2,000.00" stacks and "$10.00/$20.00" on every Play Money cash table.
// Player screens format amounts with playMoney(); only the admin (which also shows real
// NervixPay funding) and the helpers themselves may use the dollar formatter money().
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const ALLOWED = new Set([
  'lib/api.ts', 'lib/tournamentMoney.ts', 'pages/Admin.tsx',
  'components/AdminTransactions.tsx', 'components/AdminGrantDialog.tsx',
]);

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test('player screens never import the dollar formatter', () => {
  const offenders = sourceFiles(SRC)
    .map((file) => [relative(SRC, file), readFileSync(file, 'utf8')])
    .filter(([rel, text]) => !ALLOWED.has(rel) && /import \{[^}]*\bmoney\b[^}]*\} from '[./]*\/?(?:\.\.\/)*lib\/api'/.test(text))
    .map(([rel]) => rel);
  assert.deepEqual(offenders, [], `use playMoney() from lib/tournamentMoney:\n${offenders.join('\n')}`);
});

test('the cash table formats stacks, bets and blinds without a dollar sign', () => {
  const page = readFileSync(join(SRC, 'pages', 'TablePage.tsx'), 'utf8');
  assert.match(page, /spinTableChips\(v, state\.spin\.chipUnit\) : playMoney\(v \|\| 0\)/);
  assert.match(page, /\$\{playMoney\(state\.sb\)\}\/\$\{playMoney\(state\.bb\)\}/);
  assert.doesNotMatch(page, /[^.\w]money\(/);
});
