// A player told they joined or left a waiting list must not see a restart undo it: a change the
// player is answered about is saved first, and when the save fails nothing changes and they are
// told to try again. A change the server makes on its own goes ahead and is saved again later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, sleep, startServer } from './test-helpers.js';

const TABLE = 'wsf-heads-up';
const QUEUE = `t:${TABLE}`;
const PASSWORD = 'disposable-save-pass';

const readSaved = (dataDir) => {
  const db = openFixtureDb(dataDir);
  try {
    return JSON.parse(db.prepare('SELECT state FROM waitlist_state WHERE id = 1').get()?.state ?? '{"queues":{}}');
  } finally {
    db.close();
  }
};
const setSavesFail = (dataDir, fail) => {
  const db = openFixtureDb(dataDir);
  try {
    db.exec(fail
      ? `CREATE TRIGGER IF NOT EXISTS wsf_no_update BEFORE UPDATE ON waitlist_state BEGIN SELECT RAISE(ABORT, 'disk full'); END;
         CREATE TRIGGER IF NOT EXISTS wsf_no_insert BEFORE INSERT ON waitlist_state BEGIN SELECT RAISE(ABORT, 'disk full'); END;`
      : 'DROP TRIGGER IF EXISTS wsf_no_update; DROP TRIGGER IF EXISTS wsf_no_insert;');
  } finally {
    db.close();
  }
};

test('joining and leaving are answered only once saved; a server-side change is saved again later', { timeout: 120000 }, async () => {
  const srv = await startServer({ env: { GGPOKER_DISCONNECT_GRACE_MS: '100' } });
  const sockets = [];
  const open = async (token) => {
    const sock = srv.socket(token);
    await sock.opened;
    sockets.push(sock);
    return sock;
  };
  try {
    const admin = await srv.login('admin', 'admin123');
    const created = await srv.post('/api/admin/tables', {
      token: admin,
      body: { id: TABLE, name: 'Save Failure Heads-Up', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 4000, seats: 2, sort: 0 },
    });
    assert.equal(created.status, 200);
    const register = async (login) => {
      const res = await srv.post('/api/auth/register', { body: { login, nick: `Nick ${login}`, password: PASSWORD } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return { token: res.data.token, id: res.data.user.id };
    };
    const [b, c, d] = [await register('wsf_b'), await register('wsf_c'), await register('wsf_d')];
    const bSock = await open(b.token);
    bSock.send({ type: 'join_table', tableId: TABLE, buyin: 2000 });
    await bSock.next((m) => m.type === 'state' && m.state.id === TABLE && m.state.actor === b.id && m.state.street === 'preflop', 10000);
    const queuedFor = async (token) => (await srv.get('/api/waitlists/me', { token })).data.queues.some((q) => q.queueKey === QUEUE);

    // C queues with a Club quote while saves work.
    const cSock = await open(c.token);
    cSock.send({ type: 'join_table', tableId: TABLE, buyin: 2000, quotedRake: { percent: 5, cap: 300 } });
    assert.equal((await cSock.nextType('waitlist')).position, 1);
    assert.deepEqual(readSaved(srv.dataDir).queues[QUEUE], [c.id]);

    setSavesFail(srv.dataDir, true);
    // C asks to leave: refused, and C still waits, in memory and on disk, with the quote.
    const leave = await srv.del(`/api/tables/${TABLE}/waitlist`, { token: c.token });
    assert.equal(leave.status, 503);
    assert.match(leave.data.error, /Nothing changed/);
    assert.equal(await queuedFor(c.token), true);
    assert.deepEqual(readSaved(srv.dataDir).quotes[QUEUE], { [c.id]: { percent: 5, cap: 300 } });
    // D asks to join from a Club card: refused, and D is not queued.
    const dSock = await open(d.token);
    dSock.send({ type: 'join_table', tableId: TABLE, buyin: 2000, quotedRake: { percent: 5, cap: 300 } });
    assert.match((await dSock.nextType('error')).error, /could not be saved/);
    assert.equal(await queuedFor(d.token), false);

    // The server drops C's last tab on its own: C leaves the queue even though the save fails...
    await cSock.close();
    let still = true;
    for (let i = 0; i < 30 && still; i += 1) {
      still = await queuedFor(c.token);
      if (still) await sleep(100);
    }
    assert.equal(still, false);
    assert.deepEqual(readSaved(srv.dataDir).queues[QUEUE], [c.id], 'the save failed');
    // ...and once saves work again, the sweep saves that change.
    setSavesFail(srv.dataDir, false);
    let saved = readSaved(srv.dataDir);
    for (let i = 0; i < 40 && saved.queues[QUEUE]; i += 1) {
      await sleep(100);
      saved = readSaved(srv.dataDir);
    }
    assert.equal(saved.queues[QUEUE], undefined);
    assert.deepEqual(saved.quotes, {});

    // With saves working, joining and leaving are answered as before.
    dSock.send({ type: 'join_table', tableId: TABLE, buyin: 2000, quotedRake: { percent: 5, cap: 300 } });
    assert.equal((await dSock.nextType('waitlist')).position, 1);
    assert.deepEqual((await srv.del(`/api/tables/${TABLE}/waitlist`, { token: d.token })).data, { ok: true, left: true });
    assert.equal(readSaved(srv.dataDir).queues[QUEUE], undefined);
  } finally {
    await Promise.all(sockets.map((s) => s.close()));
    await srv.stop();
  }
});
