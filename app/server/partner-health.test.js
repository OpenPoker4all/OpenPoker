// SPDX-License-Identifier: AGPL-3.0-only
// What the console says about a club or a creator before something goes wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { creatorHealth, moneyByMonth, organizerHealth, versionsByPlugin } from './partner-health.js';

const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const inDays = (days) => new Date(NOW + days * 86_400_000).toISOString();
const club = ({ membership, billing, counts, ...rest } = {}) => ({
  banned: false, isCovered: false, nervixPay: { status: 'verified' }, sundayCrown: { enabled: false },
  membership: { active: true, expiresAt: inDays(25), autoRenew: false, autoRenewPriceCents: null, ...membership },
  billing: { balanceCents: 0, ...billing },
  counts: { pending: 0, openBuybacks: 0, openFunding: 0, openSessionCredits: 0, privateTables: 1, privateTournaments: 1, approved: 4, ...counts }, ...rest,
});
const codes = (health) => health.warnings.map(({ code }) => code);

test('a club with a long membership and nothing waiting is well', () => {
  assert.deepEqual(organizerHealth(club(), NOW), { level: 'good', warnings: [] });
});

test('a club is warned about before its membership runs out, and not when a paid renewal is ready', () => {
  const ending = organizerHealth(club({ membership: { expiresAt: inDays(5) } }), NOW);
  assert.equal(ending.level, 'risk');
  assert.deepEqual(codes(ending), ['membership_ending']);
  assert.equal(ending.warnings[0].at, inDays(5));
  const renews = { expiresAt: inDays(5), autoRenew: true, autoRenewPriceCents: 900 };
  assert.deepEqual(codes(organizerHealth(club({ membership: renews, billing: { balanceCents: 899 } }), NOW)), ['renewal_unpaid']);
  assert.equal(organizerHealth(club({ membership: renews, billing: { balanceCents: 900 } }), NOW).level, 'good');
  assert.equal(organizerHealth(club({ membership: { ...renews, expiresAt: inDays(25) } }), NOW).level, 'watch', 'time enough to add money');
});

test('an ended membership stops a club, except where the owner plan covers it', () => {
  const ended = { active: false, expiresAt: inDays(-1) };
  assert.equal(organizerHealth(club({ membership: ended }), NOW).level, 'stopped');
  assert.equal(organizerHealth(club({ membership: ended, isCovered: true }), NOW).level, 'good');
  assert.deepEqual(codes(organizerHealth(club({ banned: true }), NOW)), ['banned']);
});

test('work left waiting and a broken payment connection are named with their number', () => {
  const health = organizerHealth(club({ counts: { pending: 3, openBuybacks: 1, openFunding: 1 }, nervixPay: { status: 'error' } }), NOW);
  assert.equal(health.level, 'watch');
  assert.deepEqual(health.warnings.map(({ code, count }) => [code, count]), [['members_waiting', 3], ['chips_waiting', 2], ['payments_broken', undefined]]);
  assert.deepEqual(codes(organizerHealth(club({ counts: { privateTables: 0, privateTournaments: 0 } }), NOW)), ['nothing_to_play']);
});

test('a creator with something to sell is at risk while buyers cannot pay', () => {
  const creator = { banned: false, membership: { active: true, expiresAt: inDays(20) }, diagnostics: { checkoutReady: false }, counts: { offers: 1, pendingSubmissions: 0, reviewOrders: 0 } };
  assert.deepEqual(codes(creatorHealth(creator, NOW)), ['checkout_blocked']);
  assert.equal(creatorHealth(creator, NOW).level, 'risk');
  assert.equal(creatorHealth({ ...creator, counts: { ...creator.counts, offers: 0 } }, NOW).level, 'good', 'nothing for sale yet');
  assert.equal(creatorHealth({ ...creator, isCovered: true, diagnostics: { checkoutReady: true }, membership: { active: false, expiresAt: null } }, NOW).level, 'good', 'the owner plan covers it');
  assert.deepEqual(codes(creatorHealth({ ...creator, diagnostics: { checkoutReady: true }, membership: { active: true, expiresAt: inDays(2) }, counts: { offers: 1, pendingSubmissions: 2, reviewOrders: 1 } }, NOW)), ['membership_ending', 'plugins_waiting', 'orders_waiting']);
});

test('money is added up per month, newest first, with what was given back', () => {
  const rows = [{ at: '2026-12-02T00:00:00Z', in: 500, out: 100 }, { at: '2026-12-20 10:00:00', in: 200, out: 0 }, { at: '2026-11-30T23:59:59Z', in: 0, out: 50 }];
  assert.deepEqual(moneyByMonth(rows), [{ month: '2026-12', in: 700, out: 100 }, { month: '2026-11', in: 0, out: 50 }]);
});

test('each plugin lists its versions, and which one runs', () => {
  const submissions = [
    { plugin_id: 'rake-lab', pr_number: 230, head_sha: 'b'.repeat(40), status: 'submitted', reason: '', created_at: '2026-12-20T00:00:00Z' },
    { plugin_id: 'rake-lab', pr_number: 224, head_sha: 'a'.repeat(40), status: 'published', reason: '', created_at: '2026-12-01T00:00:00Z' },
    { plugin_id: 'other', pr_number: 9, head_sha: 'c'.repeat(40), status: 'rejected', reason: 'No tests', created_at: '2026-12-03T00:00:00Z' },
  ];
  const plugins = versionsByPlugin(submissions, [{ id: 'rake-lab', version: '1.0.0', prNumber: 224 }]);
  assert.deepEqual(plugins.map(({ id, runs }) => [id, runs]), [['rake-lab', '1.0.0'], ['other', null]]);
  assert.deepEqual(plugins[0].versions.map(({ prNumber, isRunning }) => [prNumber, isRunning]), [[230, false], [224, true]]);
});
