// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createContributorSubmissions, verifyContribution, pullNumber } from './contributor-submissions.js';
import { ensureMarketplaceSchema } from './marketplace.js';
import { ensureMarketplaceCommerceSchema } from './marketplace-commerce.js';

const SHA = 'a'.repeat(40), OTHER = 'b'.repeat(40);
const registration = { accessScope: 'player', id: 'test-plugin', name: 'Test Plugin', summary: 'A reviewed test plugin', version: '1.0.0', prNumber: 123, playPath: '/?play=1' };
function fixture(installed = true) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1),(2); CREATE TABLE audit_log(actor TEXT,action TEXT,detail TEXT)');
  ensureMarketplaceSchema(db);
  ensureMarketplaceCommerceSchema(db);
  let active = true, approved = true, merged = false, sha = SHA, duringVerify, bound, revoked, bindError;
  const service = createContributorSubmissions({ db, registrations: installed ? [registration] : [],
    billing: { account: () => ({ memberships: { contributor: { active } } }) },
    commerce: {
      publisherForUser: (id) => ({ id: `publisher-${id}`, status: approved ? 'approved' : 'pending' }),
      bindOffer: (offer) => { if (bindError) throw bindError; bound = offer; },
      revokeOffer: (offer) => {
        revoked = offer;
      },
    },
    verify: async (number) => { duringVerify?.(); return { pr_number: number, head_sha: sha, author: 'test-author', merged, ci_url: 'https://github.com/OpenPoker4all/OpenPoker/actions/runs/1' }; },
  });
  return { db, service, bound: () => bound, revoked: () => revoked, set: (values) => { if ('active' in values) active = values.active; if ('approved' in values) approved = values.approved; if ('merged' in values) merged = values.merged; if ('sha' in values) sha = values.sha; if ('duringVerify' in values) duringVerify = values.duringVerify; if ('bindError' in values) bindError = values.bindError; } };
}
const body = { pluginId: 'test-plugin', prUrl: 'https://github.com/OpenPoker4all/OpenPoker/pull/123', notes: 'Tested locally with chip conservation and disconnect checks.' };
const review = (action, extra = {}) => ({ action, reason: 'Reviewed the implementation and test evidence.', authorConfirmed: true, ...extra });

test('membership and approved publisher are required even when local billing is disabled', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  f.set({ active: false }); await assert.rejects(f.service.submit(1, body), { status: 402 });
  f.set({ active: true, approved: false }); await assert.rejects(f.service.submit(1, body), { status: 403 });
  assert.equal(f.service.list(1).length, 0);
});

test('submission fixes the commit, is owner scoped, and replays without duplication', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const one = await f.service.submit(1, body);
  assert.equal((await f.service.submit(1, body)).id, one.id);
  assert.equal(f.service.list(2).length, 0);
  await assert.rejects(f.service.submit(2, body), { status: 409 });
  f.set({ merged: true, sha: OTHER });
  await assert.rejects(f.service.review(one.id, review('approve'), 'admin'), /Changed commits/);
  assert.equal(f.service.list(1)[0].head_sha, SHA);
});

test('approval requires merge and author verification; publication is separate and revocable', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const one = await f.service.submit(1, body);
  await assert.rejects(f.service.review(one.id, review('approve'), 'admin'), /must be merged/);
  f.set({ merged: true });
  await assert.rejects(f.service.review(one.id, review('publish'), 'admin'), /status approved/);
  await assert.rejects(f.service.review(one.id, review('approve', { authorConfirmed: false }), 'admin'), /Confirm/);
  await f.service.review(one.id, review('approve'), 'admin');
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM marketplace_products WHERE id='contrib-test-plugin'").get().n, 0);
  await f.service.review(one.id, review('publish'), 'admin');
  assert.equal(f.db.prepare("SELECT status FROM marketplace_products WHERE id='contrib-test-plugin'").get().status, 'available');
  assert.equal(f.db.prepare("SELECT access_scope FROM marketplace_products WHERE id='contrib-test-plugin'").get().access_scope, 'player');
  assert.equal(f.service.list(1)[0].status, 'published');
  await assert.rejects(f.service.review(one.id, review('publish'), 'admin'), /status approved/);
  await f.service.review(one.id, review('revoke'), 'admin');
  assert.deepEqual(f.revoked(), { productId: 'contrib-test-plugin', publisherId: 'publisher-1', actor: 'admin', reason: review('revoke').reason });
  assert.equal(f.db.prepare("SELECT status FROM marketplace_products WHERE id='contrib-test-plugin'").get().status, 'archived');
});

test('a dedicated admin offer action binds one-time USD pricing to the recorded publisher', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const one = await f.service.submit(1, body); f.set({ merged: true });
  await f.service.review(one.id, review('approve'), 'admin');
  await f.service.review(one.id, review('publish'), 'admin');
  await f.service.review(one.id, review('offer', { priceCents: 12_345 }), 'admin');
  assert.deepEqual(f.bound(), { productId: 'contrib-test-plugin', publisherId: 'publisher-1', actor: 'admin' });
  assert.deepEqual({ ...f.db.prepare("SELECT status,pricing,price_cents,currency FROM marketplace_products WHERE id='contrib-test-plugin'").get() },
    { status: 'available', pricing: 'one_time', price_cents: 12_345, currency: 'USD' });
  assert.equal(f.service.list(1)[0].status, 'published');
});

test('a later published version needs its own paid offer', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  f.set({merged:true});
  for (const sha of ['1'.repeat(40),'2'.repeat(40)]) {
    f.set({sha});
    const submission = await f.service.submit(1,body);
    await f.service.review(submission.id,review('approve'),'admin');
    await f.service.review(submission.id,review('publish'),'admin');
    const listing = f.db.prepare("SELECT pricing,price_cents FROM marketplace_products WHERE id='contrib-test-plugin'").get();
    assert.deepEqual({...listing},{pricing:'quote',price_cents:null});
    await f.service.review(submission.id,review('offer',{priceCents:1000}),'admin');
  }
});

test('offers fail closed for invalid prices, unpublished versions, changed registrations and publisher substitution', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const one = await f.service.submit(1, body); f.set({ merged: true });
  await f.service.review(one.id, review('approve'), 'admin');
  await assert.rejects(f.service.review(one.id, review('offer', { priceCents: 100 }), 'admin'), /status published/);
  await f.service.review(one.id, review('publish'), 'admin');
  for (const priceCents of [0, -1, 1.5, '100', 9_000_000_001]) {
    await assert.rejects(f.service.review(one.id, review('offer', { priceCents }), 'admin'), /USD cents/);
  }
  f.db.prepare('UPDATE contributor_submissions SET publisher_id=? WHERE id=?').run('publisher-2', one.id);
  await assert.rejects(f.service.review(one.id, review('offer', { priceCents: 100 }), 'admin'), /recorded publisher/);
  f.db.prepare('UPDATE contributor_submissions SET publisher_id=? WHERE id=?').run('publisher-1', one.id);
  f.db.prepare('UPDATE contributor_submissions SET pr_number=? WHERE id=?').run(124, one.id);
  await assert.rejects(f.service.review(one.id, review('offer', { priceCents: 100 }), 'admin'), /registered plugin/);
});

test('offer pricing rolls back when commerce binding fails', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const one = await f.service.submit(1, body); f.set({ merged: true });
  await f.service.review(one.id, review('approve'), 'admin');
  await f.service.review(one.id, review('publish'), 'admin');
  f.set({ bindError: new Error('binding failed') });
  await assert.rejects(f.service.review(one.id, review('offer', { priceCents: 500 }), 'admin'), /binding failed/);
  assert.deepEqual({ ...f.db.prepare("SELECT pricing,price_cents,currency FROM marketplace_products WHERE id='contrib-test-plugin'").get() },
    { pricing: 'quote', price_cents: null, currency: 'USD' });
});

test('revocation withdraws the listing without mass-revoking settled paid access', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const one = await f.service.submit(1, body); f.set({ merged: true });
  await f.service.review(one.id, review('approve'), 'admin');
  await f.service.review(one.id, review('publish'), 'admin');
  f.db.exec('PRAGMA foreign_keys=OFF');
  f.db.exec(`INSERT INTO marketplace_paid_access(order_id,user_id,product_id,status,starts_at,created_at,updated_at)
    VALUES ('order-1',2,'contrib-test-plugin','active','2026-01-01','2026-01-01','2026-01-01')`);
  await f.service.review(one.id, review('revoke'), 'admin');
  assert.equal(f.db.prepare("SELECT status FROM marketplace_products WHERE id='contrib-test-plugin'").get().status, 'archived');
  assert.equal(f.db.prepare("SELECT status FROM marketplace_paid_access WHERE order_id='order-1'").get().status, 'active');
});

test('merged plugins cannot activate until their registration is in the running release', async (t) => {
  const f = fixture(false); t.after(() => f.db.close());
  const one = await f.service.submit(1, body); f.set({ merged: true });
  await f.service.review(one.id, review('approve'), 'admin');
  await assert.rejects(f.service.review(one.id, review('publish'), 'admin'), /Deploy the merged plugin/);
  assert.equal(f.service.list(1)[0].status, 'approved');
});

test('eligibility and status are checked again after asynchronous GitHub verification', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  f.set({ duringVerify: () => f.set({ active: false }) });
  await assert.rejects(f.service.submit(1, body), { status: 402 });
  f.set({ duringVerify: undefined, active: true, merged: true });
  const one = await f.service.submit(1, body);
  await Promise.all([f.service.review(one.id, review('approve'), 'admin'), assert.rejects(f.service.review(one.id, review('approve'), 'admin'), { status: 409 })]);
});

test('review and publication roll back if their audit cannot be recorded', async (t) => {
  const f = fixture(); t.after(() => f.db.close());
  const one = await f.service.submit(1, body); f.set({ merged: true });
  await f.service.review(one.id, review('approve'), 'admin');
  f.db.exec("CREATE TRIGGER fail_review BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'audit failed'); END");
  await assert.rejects(f.service.review(one.id, review('publish'), 'admin'), /audit failed/);
  assert.equal(f.service.list(1)[0].status, 'approved');
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM marketplace_products WHERE id='contrib-test-plugin'").get().n, 0);
});

test('PR URLs cannot select another host, repository, fragment or query', () => {
  assert.equal(pullNumber(body.prUrl), 123);
  for (const url of ['http://localhost/pull/123', body.prUrl + '?x=1', body.prUrl + '#x', body.prUrl.replace('OpenPoker4all', 'attacker')]) assert.throws(() => pullNumber(url));
});

test('GitHub verification uses the latest CI for the exact head and fails closed', async () => {
  let latest = 'success', wrong = false, calls = [];
  const fetcher = async (url, options) => {
    calls.push(url); assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => url.includes('/pulls/') ? { base: { ref: 'main', repo: { full_name: 'OpenPoker4all/OpenPoker' } }, head: { sha: SHA }, user: { login: 'alice' }, merged: true }
      : { workflow_runs: [{ id: 2, head_sha: wrong ? OTHER : SHA, event: 'pull_request', status: 'completed', conclusion: latest }, { id: 1, head_sha: OTHER, event: 'pull_request', status: 'completed', conclusion: 'success' }] } };
  };
  assert.equal((await verifyContribution(123, { fetcher })).head_sha, SHA);
  assert.ok(calls[1].includes(`head_sha=${SHA}`));
  latest = 'failure'; await assert.rejects(verifyContribution(123, { fetcher }), /latest OpenPoker CI/);
  latest = 'success'; wrong = true; await assert.rejects(verifyContribution(123, { fetcher }), /latest OpenPoker CI/);
  await assert.rejects(verifyContribution(123, { fetcher: async () => ({ ok: false }) }), { status: 502 });
});
