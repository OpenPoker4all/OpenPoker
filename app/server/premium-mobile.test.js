import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../src/components/' + file, import.meta.url), 'utf8');

test('club, creator and squeeze balances use the wallet credit unit', () => {
  for (const [file, field] of [['ClubLibrary','balance_cents'], ['OrganizerBilling','balance_cents'], ['OrganizerBilling','fee_credit_cents'], ['SqueezePlugin','service_credit_balance_cents']]) {
    assert.ok(read(file + '.tsx').includes('credits(account.' + field + ')'), file + ': ' + field);
  }
});

test('Creator releases retain named fields in the narrow layout', () => {
  const view = read('CreatorStudioOverview.tsx');
  for (const name of ['Plugin', 'Status', 'PR', 'Release']) {
    assert.ok(view.includes('data-label="' + name + '"'), name);
  }
  assert.ok(read('workspace-gold.css').includes('content:attr(data-label)'));
});
