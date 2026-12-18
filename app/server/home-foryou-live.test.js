import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  agoLabel, durationLabel, nextUtcMidnight, pickLiveSeries, readOwnRecentTable, readRecentTable, rememberRecentTable,
} from '../src/lib/forYou.ts';

const NOW = Date.UTC(2026, 11, 6, 19, 16, 0);
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('the recent table round-trips through storage and ignores junk', () => {
  const s = memory();
  assert.equal(readRecentTable(s), null);
  rememberRecentTable('nlh-diamond-02', undefined, NOW, s);
  assert.deepEqual(readRecentTable(s), { id: 'nlh-diamond-02', at: NOW });
  s.setItem('op.recentTable', '{bad');
  assert.equal(readRecentTable(s), null);
  s.setItem('op.recentTable', JSON.stringify({ id: 5, at: NOW }));
  assert.equal(readRecentTable(s), null);
  assert.equal(readRecentTable(null), null);
});

test('a seat is remembered for the account that took it, not for the next one on this browser', () => {
  const s = memory();
  rememberRecentTable('nlh-diamond-02', 41, NOW, s);
  assert.deepEqual(readOwnRecentTable(41, s), { id: 'nlh-diamond-02', at: NOW, owner: 41 });
  assert.equal(readOwnRecentTable(42, s), null, 'another account sees no Jump back in');
  assert.equal(readOwnRecentTable(undefined, s), null, 'signed-out visitors see none');
  rememberRecentTable('plo-ruby-01', undefined, NOW, s);
  assert.equal(readOwnRecentTable(41, s), null, 'a seat with no known account is nobody\'s');
});

test('agoLabel and durationLabel read like a person would say them', () => {
  assert.equal(agoLabel(NOW - 20_000, NOW), 'just now');
  assert.equal(agoLabel(NOW - 12 * 60_000, NOW), '12m ago');
  assert.equal(agoLabel(NOW - 3 * 3_600_000, NOW), '3h ago');
  assert.equal(agoLabel(NOW - 50 * 3_600_000, NOW), '2d ago');
  assert.equal(agoLabel(NOW + 5000, NOW), 'just now');
  assert.equal(durationLabel(4 * 3_600_000 + 44 * 60_000), '4h 44m');
  assert.equal(durationLabel(12 * 60_000), '12m');
  assert.equal(durationLabel(10_000), '1m');
  assert.equal(durationLabel(51 * 3_600_000), '2d 3h');
});

test('the freebie reopens at the next UTC midnight', () => {
  assert.equal(nextUtcMidnight(NOW), Date.UTC(2026, 11, 7));
  assert.equal(nextUtcMidnight(Date.UTC(2026, 11, 31, 23, 59)), Date.UTC(2027, 0, 1));
});

test('pickLiveSeries takes the biggest guarantee within a day, else the soonest', () => {
  const at = (h) => new Date(NOW + h * 3_600_000).toISOString();
  const ev = (id, gtd, h, extra = {}) => ({ id, name: id, gtd, start_at: at(h), status: 'registering', ...extra });
  const list = [
    ev('small-soon', 1_000_000, 1),
    ev('big-today', 25_000_000, 5),
    ev('huge-later', 100_000_000, 40),
    ev('private-huge', 900_000_000, 2, { private: 1 }),
    ev('br', 900_000_000, 2, { game: 'battleroyale' }),
    ev('running', 900_000_000, -1, { status: 'running' }),
    ev('off', 900_000_000, 2, { enabled: 0 }),
    ev('satellite', 0, 0.5),
    ev('cash-chip', 900_000_000, 2, { chip_economy: 1 }),
  ];
  assert.equal(pickLiveSeries(list, NOW)?.id, 'big-today');
  assert.equal(pickLiveSeries([ev('a', 5, 30), ev('b', 9, 50)], NOW)?.id, 'a');
  assert.equal(pickLiveSeries([ev('past', 5, -2)], NOW), null);
  assert.equal(pickLiveSeries([], NOW), null);
});

test('the table page remembers seats, not watching', () => {
  const src = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
  assert.match(src, /if \(!msg\.observe\) \{ markSeatedHere\(tableId\); rememberRecentTable\(tableId, msg\.userId\); \}/);
});

test('pickLiveSeries compares guarantees in one unit', () => {
  const at = new Date(NOW + 3_600_000).toISOString();
  const base = { status: 'registering', start_at: at };
  const legacy = { ...base, id: 'legacy-30k', name: 'Legacy', gtd: 3_000_000 };
  const gg = { ...base, id: 'gg-100k', name: 'GG', gtd: 100_000, whole: true };
  const cents = (t) => t.gtd * (t.whole ? 100 : 1);
  assert.equal(pickLiveSeries([legacy, gg], NOW)?.id, 'legacy-30k', 'raw values mislead');
  assert.equal(pickLiveSeries([legacy, gg], NOW, cents)?.id, 'gg-100k');
});

test('the For You row normalises guarantees and rereads the daily gift when the UTC day turns', () => {
  const row = readFileSync(new URL('../src/components/home/ForYouRow.tsx', import.meta.url), 'utf8');
  assert.match(row, /pickLiveSeries\(events, now, guaranteeCents\)/);
  assert.match(row, /usesWholePlayChips\(t\) \? 100 : 1/);
  assert.match(row, /const utcDay = Math\.floor\(now \/ DAY_MS\);/);
  assert.match(row, /\}, \[userId, utcDay\]\);/);
});
