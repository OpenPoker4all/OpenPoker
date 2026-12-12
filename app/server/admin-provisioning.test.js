import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

const MERCHANT = '0f8fad5b-d9cb-469f-a165-70867728950e';

test('superadmin can provision organizer and creator; ordinary users cannot', async () => {
  const s = await startServer();
  try {
    const plain = await s.post('/api/auth/register', { body: { login: 'prov_plain', nick: 'Plain', password: 'secret12' } });
    const admin = await s.login('admin', 'admin123');
    const denied = await s.post('/api/admin/organizers', { token: plain.data.token, body: { login: 'org1', nick: 'Org', password: 'secret12' } });
    assert.equal(denied.status, 403);
    const org = await s.post('/api/admin/organizers', { token: admin, body: { login: 'org1', nick: 'Org', password: 'secret12', description: 'Club' } });
    assert.equal(org.status, 201, JSON.stringify(org.data));
    const creator = await s.post('/api/admin/creators', { token: admin, body: { login: 'creator1', nick: 'Creator', password: 'secret12', kind: 'company', nervixpayMerchantId: MERCHANT } });
    assert.equal(creator.status, 201, JSON.stringify(creator.data));
    const db = await import('node:sqlite').then(({ DatabaseSync }) => new DatabaseSync(`${s.dataDir}/ggpoker.db`));
    const oid = db.prepare('SELECT id FROM users WHERE login=?').get('org1').id;
    const cid = db.prepare('SELECT id FROM users WHERE login=?').get('creator1').id;
    assert.equal(db.prepare("SELECT active FROM organizer_billing_memberships WHERE user_id=? AND role='organizer'").get(oid).active, 1);
    assert.equal(db.prepare('SELECT owner_id FROM organizer_club_profiles WHERE owner_id=?').get(oid).owner_id, oid);
    assert.equal(db.prepare('SELECT slug FROM organizer_club_slugs WHERE owner_id=?').get(oid).slug, 'org');
    assert.equal(org.data.casino.url, 'https://org.openplayers.live');
    assert.equal(org.data.casino.previewPath, '/c/org');
    assert.equal(org.data.marketplacePath, '/marketplace');
    assert.equal(db.prepare("SELECT status FROM marketplace_publishers WHERE owner_user_id=?").get(cid).status, 'approved');
    db.close();
  } finally { await s.stop(); }
});

test('organizer provisioning keeps a free entry, defaults to $1 and rejects fees off the 25-cent grid', async () => {
  const s = await startServer();
  try {
    const admin = await s.login('admin', 'admin123');
    const make = (login, extra) => s.post('/api/admin/organizers', { token: admin, body: { login, nick: login, password: 'secret12', ...extra } });
    assert.equal((await make('org_free', { entryFeeCents: 0 })).status, 201);
    assert.equal((await make('org_default', {})).status, 201);
    const odd = await make('org_odd', { entryFeeCents: 101 });
    assert.equal(odd.status, 400);
    assert.equal((await make('org_text', { entryFeeCents: 'abc' })).status, 400);
    const db = await import('node:sqlite').then(({ DatabaseSync }) => new DatabaseSync(`${s.dataDir}/ggpoker.db`));
    const fee = (login) => db.prepare('SELECT p.entry_fee_cents fee FROM organizer_club_profiles p JOIN users u ON u.id=p.owner_id WHERE u.login=?').get(login)?.fee;
    assert.equal(fee('org_free'), 0);
    assert.equal(fee('org_default'), 100);
    assert.equal(db.prepare('SELECT 1 FROM users WHERE login=?').get('org_odd'), undefined, 'a rejected fee creates no account');
    db.close();
  } finally { await s.stop(); }
});

test('creator provisioning requires a NervixPay merchant ID because the publisher profile cannot change later', async () => {
  const s = await startServer();
  try {
    const admin = await s.login('admin', 'admin123');
    const missing = await s.post('/api/admin/creators', { token: admin, body: { login: 'creator_nomid', nick: 'No ID', password: 'secret12' } });
    assert.equal(missing.status, 400);
    const bad = await s.post('/api/admin/creators', { token: admin, body: { login: 'creator_badmid', nick: 'Bad ID', password: 'secret12', nervixpayMerchantId: 'not-a-merchant' } });
    assert.equal(bad.status, 400);
    const db = await import('node:sqlite').then(({ DatabaseSync }) => new DatabaseSync(`${s.dataDir}/ggpoker.db`));
    assert.equal(db.prepare("SELECT 1 FROM users WHERE login IN ('creator_nomid','creator_badmid')").get(), undefined);
    db.close();
  } finally { await s.stop(); }
});
