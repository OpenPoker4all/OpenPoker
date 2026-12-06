// SuperAdmin gaps found on 2026-12-06: the server could cancel and refund a stuck tournament
// (POST /api/admin/tournaments/:id/cancel) and ban or unban a user, but the admin panel had
// no button for either, so running the live site meant calling the API by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const api = read('../src/lib/api.ts');
const admin = read('../src/pages/Admin.tsx');

test('the admin client can cancel a tournament through the refunding route', () => {
  assert.match(api, /cancelTournament: \(id: string\) => request<[^>]+>\(`\/api\/admin\/tournaments\/\$\{encodeURIComponent\(id\)\}\/cancel`, \{ method: 'POST' \}\)/);
});

test('an unfinished Play Money tournament has a confirmed Cancel & refund button', () => {
  assert.match(admin, /canCancelTournament\(t\) && <button[^>]*onClick=\{\(\) => cancelTournament\(t\)\}>Cancel &amp; refund<\/button>/);
  assert.match(admin, /const canCancelTournament = \(t: any\) => !t\.chip_economy && t\.status !== 'completed' && t\.status !== 'cancelled';/);
  assert.match(admin, /window\.confirm\(`Cancel "\$\{t\.name\}" and refund every entry\?/);
  assert.match(admin, /await api\.admin\.cancelTournament\(t\.id\)/);
});

test('a user can be banned and unbanned from the users list, with a confirm before a ban', () => {
  assert.match(admin, /onClick=\{\(\) => toggleBan\(u\)\}>\{u\.banned \? 'Unban' : 'Ban'\}<\/button>/);
  assert.match(admin, /api\.admin\.userAction\(u\.id, \{ action: u\.banned \? 'unban' : 'ban' \}\)/);
  assert.match(admin, /if \(!u\.banned && !window\.confirm\(`Ban \$\{u\.nick\} \(\$\{u\.login\}\)\?/);
});
