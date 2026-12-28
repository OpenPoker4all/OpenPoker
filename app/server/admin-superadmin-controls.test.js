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
  // The call names the run the page showed, so a cancel cannot land on the event's next run.
  assert.match(api, /cancelTournament: \(id: string, startAt: string, run\?: string\) => toSameBuild\(\(\) => request<[^>]+>\(`\/api\/admin\/tournaments\/\$\{encodeURIComponent\(id\)\}\/cancel`, \{ method: 'POST', body: JSON\.stringify\(\{ startAt, run \}\) \}\)\)/);
});

test('an unfinished Play Money tournament has a confirmed Cancel & refund button', () => {
  assert.match(admin, /canCancelTournament\(t\) && <button[^>]*onClick=\{\(\) => cancelTournament\(t\)\}>Cancel &amp; refund<\/button>/);
  assert.match(admin, /const canCancelTournament = \(t: any\) => t\.chip_economy \? t\.status === 'registering' : t\.status !== 'completed' && t\.status !== 'cancelled';/);
  assert.match(admin, /window\.confirm\(`Cancel "\$\{t\.name\}" and refund every entry\?/);
  assert.match(admin, /await api\.admin\.cancelTournament\(t\.id, t\.start_at, t\.run_id\)/);
});

test('a user can be banned and unbanned from the users list, each with a reason', () => {
  assert.match(admin, /onClick=\{\(\) => setBanning\(u\)\}>\{u\.banned \? 'Unban' : 'Ban'\}<\/button>/);
  assert.match(admin, /<SanctionDialog player=\{banning\} action=\{banning\.banned \? 'unban' : 'ban'\}/);
  const dialog = readFileSync(new URL('../src/components/admin/SanctionDialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /adminControlApi\.sanction\(player\.id, \{ action, reason: reason\.trim\(\)/);
  assert.match(dialog, /<input required autoFocus minLength=\{GRANT_REASON_MIN\}/);
});

// Delete was reachable only through the API. The server soft-deletes (cash out, sign out,
// anonymise, keep banned) and refuses admins; the panel offers it for non-admins other than
// yourself and asks for the login typed back.
test('a non-admin user can be deleted from the users list after typing the login', () => {
  assert.match(admin, /\{canDeleteUser\(u\) && <button[^>]*onClick=\{\(\) => deleteUser\(u\)\}>Delete<\/button>\}/);
  assert.match(admin, /const canDeleteUser = \(u: User\) => u\.id !== user\?\.id && !u\.is_admin && !String\(u\.login\)\.startsWith\('deleted:'\);/);
  assert.match(admin, /if \(typed\.trim\(\) !== u\.login\) \{/);
  assert.match(admin, /api\.admin\.userAction\(u\.id, \{ action: 'delete' \}\)/);
});
