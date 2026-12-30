import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';

test('report creation and moderation commit with their audit entries', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const db = openFixtureDb(srv.dataDir);
  t.after(() => db.close());
  const admin = await srv.login('admin', 'admin123');
  const register = async login => {
    const { status, data } = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'example987' } });
    assert.equal(status, 200);
    return data;
  };
  const reporter = await register('reporter1');
  const target = await register('target2');
  const send = () => srv.post('/api/reports', { token: reporter.token, body: { targetId: target.user.id, reason: 'Retry' } });
  const count = action => db.prepare('SELECT count(*) n FROM audit_log WHERE action = ?').get(action).n;
  const failAudit = () => db.exec(`CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log
    WHEN NEW.action IN ('report', 'report_resolved', 'report_dismissed')
    BEGIN SELECT RAISE(ABORT, 'simulated audit failure'); END`);
  const recover = () => db.exec('DROP TRIGGER fail_audit');

  failAudit();
  assert.equal((await send()).status, 500);
  assert.equal(db.prepare('SELECT count(*) n FROM reports WHERE reporter_id = ?').get(reporter.user.id).n, 0);
  assert.equal(count('report'), 0);
  recover();

  for (const [action, status] of [['resolve', 'resolved'], ['dismiss', 'dismissed']]) {
    const sent = await send();
    assert.equal(sent.status, 200);
    const id = sent.data.id;
    const close = () => srv.post('/api/admin/reports/' + id, { token: admin, body: { action } });
    const read = () => db.prepare('SELECT status, resolved_at FROM reports WHERE id = ?').get(id);
    failAudit();
    assert.equal((await close()).status, 500);
    assert.equal(read().status, 'open');
    assert.equal(read().resolved_at, null);
    assert.equal(count('report_' + status), 0);
    recover();
    assert.equal((await close()).status, 200);
    assert.equal(read().status, status);
    assert.ok(read().resolved_at);
    assert.equal((await close()).status, 409);
    assert.equal(count('report_' + status), 1);
  }
  assert.equal(count('report'), 2);
  assert.equal(db.prepare('SELECT count(*) n FROM reports WHERE reporter_id = ?').get(reporter.user.id).n, 2);
});
