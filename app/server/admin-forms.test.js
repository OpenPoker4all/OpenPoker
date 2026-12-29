// What the admin console sends and shows (src/lib/adminForms.ts), and the wiring that keeps it safe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminSections, canOpenAdmin, changedFields, fieldLabel, formTitle, pageOf, userEditBody, waitingTotal } from '../src/lib/adminForms.ts';
import { walletAmount, walletName } from '../src/lib/timelineText.ts';
import { auditQuery, transactionsQuery } from '../src/lib/api.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const player = { id: 7, nick: 'Ana', email: 'a@example.com', balance: 500, tickets: 2, vip_level: 1, is_admin: false };

test('only edited settings are sent', () => {
  assert.deepEqual(changedFields({ rake_percent: 5, maintenance: false }, { rake_percent: 4, maintenance: false }), { rake_percent: 4 });
  assert.deepEqual(changedFields({ a: 1 }, { a: 1 }), {});
});

test('renaming a player never sends their balance', () => {
  assert.deepEqual(userEditBody(player, { ...player, nick: 'Ana B' }), { action: 'set', nick: 'Ana B' });
  assert.equal(userEditBody(player, { ...player }), null);
});

test('a balance or ticket edit names the amount the form showed', () => {
  assert.deepEqual(userEditBody(player, { ...player, balance: 900, vip_level: 3 }), { action: 'set', balance: 900, vip_level: 3, expected: { balance: 500 } });
  assert.deepEqual(userEditBody(player, { ...player, tickets: 0 }).expected, { tickets: 2 });
});

test('a page past the end falls back to the last page', () => {
  const items = Array.from({ length: 52 }, (_, i) => i);
  assert.deepEqual(pageOf(items, 25, 25), { rows: items.slice(25, 50), offset: 25 });
  assert.deepEqual(pageOf(items, 500, 25), { rows: [50, 51], offset: 50 });
  assert.deepEqual(pageOf(items.slice(0, 50), 50, 25).offset, 25);
  assert.deepEqual(pageOf([], 25, 25), { rows: [], offset: 0 });
});

test('a waiting total with an unread part is unknown', () => {
  assert.equal(waitingTotal(1, 0, 2), 3);
  assert.equal(waitingTotal(1, null), null);
  assert.equal(waitingTotal(1, undefined), null);
});

test('admins see every area, support staff four, players none', () => {
  assert.equal(adminSections({ is_admin: true, staff_role: null }), null);
  assert.deepEqual(adminSections({ is_admin: false, staff_role: 'support' }), ['support', 'users', 'reports', 'chatmod']);
  assert.deepEqual(adminSections({ is_admin: false, staff_role: null }), []);
  assert.deepEqual([{ is_admin: true }, { staff_role: 'support' }, { is_admin: false }, null].map(canOpenAdmin), [true, true, false, false]);
});

test('older log pages are asked for by row id', () => {
  assert.equal(auditQuery({ limit: 50, before: 900 }), 'limit=50&before=900');
  assert.equal(transactionsQuery({ kind: 'spin', before: 12 }), 'kind=spin&before=12');
});

test('destructive row actions sit behind More, and settings come from their own page', () => {
  const admin = read('../src/pages/Admin.tsx');
  const inMore = (marker) => {
    const at = admin.indexOf(marker);
    assert.ok(at > 0, marker);
    assert.ok(admin.lastIndexOf('<MoreActions>', at) > admin.lastIndexOf('</MoreActions>', at), marker);
  };
  for (const marker of ['deleteUser(u)}>Delete', "attempt('Table deleted'", "attempt('Tournament removed'", 'cancelTournament(t)}>Cancel']) inMore(marker);
  assert.doesNotMatch(admin, /saveSettings/);
  assert.match(read('../src/components/admin/AdminGameSettings.tsx'), /api\.admin\.saveSettings\(changes\)/);
});

test('admin forms name each number and show the Play Money it comes to', () => {
  assert.equal(fieldLabel('table', 'sb', { sb: 500 }), 'Small blind, in cents (5.00)');
  assert.equal(fieldLabel('table', 'seats', { seats: 6 }), 'Seats');
  assert.equal(fieldLabel('tourney', 'buyin', { buyin: 1000 }), 'Buy-in (10.00)');
  assert.equal(fieldLabel('tourney', 'buyin', { preset: 'play_flip_go', buyin: 1000 }), 'Prize contribution per stack (1,000)');
  assert.equal(fieldLabel('tourney', 'late_reg', { late_reg: 90 }), 'Late registration, in minutes');
  assert.equal(formTitle('table', true), 'New table');
  assert.equal(formTitle('tourney', false), 'Edit tournament');
  assert.equal(formTitle('tourneyAudit', true), 'Tournament audit');
});

test('ledger amounts keep their own unit: tickets and gems are never divided by a hundred', () => {
  assert.deepEqual(['USD', 'PLAY', 'TICKET', 'GEM'].map((c) => `${walletAmount(c, 1000)} ${walletName(c)}`),
    ['10.00 Play Money', '1,000.00 Play Money', '1,000 Tickets', '1,000 Gems']);
});
