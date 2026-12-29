import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

// A page keeps a private invitation for the account it showed. Another tab can sign in to a
// different account meanwhile; the request then carries that account's credentials, and the
// invitation must not admit it.

let srv;
let admin;
const H = 3_600_000;
const EVENT = 'invite-holder';
const INVITE = 'invite-holder-token';

function withDb(fn) {
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return fn(db); } finally { db.close(); }
}

async function signup(login) {
  const res = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data;
}

const registered = (userId) => !!withDb((db) => db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(EVENT, userId));

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
  const created = await srv.post('/api/admin/tournaments', {
    token: admin,
    body: { id: EVENT, name: EVENT, buyin: 100, fee: 10, gtd: 0, start_at: new Date(Date.now() + 10 * H).toISOString(), status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 60, entrants: 0 },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  withDb((db) => {
    const ownerId = db.prepare("SELECT id FROM users WHERE login='admin'").get().id;
    db.prepare('UPDATE tournaments SET private=1, owner_id=? WHERE id=?').run(ownerId, EVENT);
    db.prepare('INSERT INTO tournament_invites(tournament_id, token) VALUES(?, ?)').run(EVENT, INVITE);
  });
});

after(async () => { await srv.stop(); });

const register = (token, body) => srv.post(`/api/tournaments/${EVENT}/register`, { token, body });

test('an invitation kept for one account does not admit another account signed in since', async () => {
  const shown = await signup('holder_shown');
  const other = await signup('holder_other');
  const stale = await register(other.token, { invite: INVITE, inviteHolder: shown.user.id });
  assert.equal(stale.status, 409, JSON.stringify(stale.data));
  assert.match(stale.data.error, /another account/);
  assert.equal(registered(other.user.id), false);

  const own = await register(shown.token, { invite: INVITE, inviteHolder: shown.user.id });
  assert.equal(own.status, 200, JSON.stringify(own.data));
  assert.equal(registered(shown.user.id), true);
});

test('an account that opened the link itself still registers, from older pages too', async () => {
  const opener = await signup('holder_opener');
  assert.equal((await register(opener.token, { invite: INVITE })).status, 200, 'pages from before this change send no holder');
  const second = await signup('holder_second');
  assert.equal((await register(second.token, { invite: INVITE, inviteHolder: second.user.id })).status, 200);
  assert.equal((await register((await signup('holder_none')).token, {})).status, 403, 'no invitation is still refused');
});
