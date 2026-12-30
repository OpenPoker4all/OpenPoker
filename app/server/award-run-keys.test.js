// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, sleep, startServer } from './test-helpers.js';
import { awardRunStamp } from './db.js';

test('an award key is the start time for a first run and unique for a run opened again', () => {
  assert.equal(awardRunStamp({ start_at: 'S' }), 'S');
  assert.equal(awardRunStamp({ start_at: 'S', award_run: '' }), 'S');
  assert.equal(awardRunStamp({ start_at: 'S', award_run: 'r2' }), 'S#r2');
});

const QUIET = { GGPOKER_TOURNEY_SCHEDULER_MS: '600000', DANGG_PLAY_ROTATION: '0', GGPOKER_SHOWCASE_TOURNAMENTS: '0' };

test('only a run that could reuse an earlier start gets a new award key', async (t) => {
  const srv = await startServer({ env: QUIET });
  t.after(() => srv.stop());
  const db = openFixtureDb(srv.dataDir);
  t.after(() => db.close());
  const id = 'award-run';
  db.prepare("INSERT INTO tournaments(id,name,buyin,status,start_at) VALUES(?,?,0,'registering','2026-12-26T12:00:00.000Z')").run(id, 'Award run');
  const key = () => awardRunStamp(db.prepare('SELECT * FROM tournaments WHERE id=?').get(id));
  const set = (sql) => db.prepare(`UPDATE tournaments SET ${sql} WHERE id=?`).run(id);
  const seen = new Set([key()]);
  const isNew = (label) => { assert.ok(!seen.has(key()), `${label}: ${key()}`); seen.add(key()); };
  assert.equal(key(), '2026-12-26T12:00:00.000Z');
  set("start_at='2026-12-26T11:00:00.000Z'"); assert.equal(key(), '2026-12-26T11:00:00.000Z', 'moving an event that has paid nothing changes no award');
  set("start_at='2026-12-26T12:00:00.000Z'");
  set("status='running'"); assert.ok(seen.has(key()), 'starting does not change the key');
  set("status='completed'"); set("status='registering',start_at='2026-12-27T12:00:00.000Z'");
  assert.equal(key(), '2026-12-27T12:00:00.000Z', 'a daily event keeps the key it has today'); seen.add(key());
  set("status='completed'"); set("status='registering'"); isNew('same start');
  set("status='completed'"); set("status='registering'"); isNew('same start again');
  db.prepare("INSERT INTO transactions(user_id,kind,amount,balance_after,memo,tournament_id) VALUES(1,'bounty',25,25,'',?)").run(id);
  set("start_at='2026-12-26T12:00:00.000Z'"); isNew('moved back to an earlier start');
  set("status='running'"); const playing = key();
  set("start_at='2026-12-20T12:00:00.000Z'"); set("start_at='2026-12-26T12:00:00.000Z'");
  assert.equal(key(), playing, 'correcting the start of an event in play keeps its key');
});

// Two players all in and one folding: by the third run the same player has busted the same way before.
test('a bounty event opened again with the same start pays every knockout it records', async (t) => {
  const srv = await startServer({ env: QUIET });
  const sockets = [];
  t.after(async () => { for (const s of sockets) s.ws.terminate(); await srv.stop(); });
  const admin = await srv.login('admin', 'admin123');
  const third = (await srv.post('/api/auth/register', { body: { login: 'thirdplayer', nick: 'Third', password: 'secret12' } })).data.token;
  const tokens = [admin, await srv.login('DansiDanutz', 'ggpoker'), third];
  const id = 'reopened-bounty';
  const event = { id, name: 'Reopened', mode: 'BOUNTY', buyin: 100, fee: 10, bounty: 50, gtd: 0, max_players: 9, starting_stack: 1000,
    blind_speed: 8, late_reg: 90, status: 'registering', start_at: new Date(Date.now() + 3600e3).toISOString() };
  const ok = async (call) => { const res = await call; assert.equal(res.status, 200, JSON.stringify(res.data)); return res.data; };
  await ok(srv.post('/api/admin/tournaments', { token: admin, body: event }));
  const db = openFixtureDb(srv.dataDir);
  t.after(() => db.close());
  const row = () => db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
  const walletPaid = () => db.prepare("SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE tournament_id=? AND kind='bounty'").get(id).n;
  const recorded = () => db.prepare('SELECT COALESCE(SUM(amount),0) n FROM bounty_cash WHERE event=?').get(id).n;
  const starts = new Set();
  for (let run = 1; run <= 3; run++) {
    for (const token of tokens) await ok(srv.post(`/api/tournaments/${id}/register`, { token }));
    if (run === 1) srv.makeDue(id);
    starts.add(row().start_at);
    const before = walletPaid();
    let stop = false, hand = 0, waited = 0;
    for (const token of tokens) {
      const { tableId } = await ok(srv.post(`/api/tournaments/${id}/play`, { token }));
      const s = srv.socket(token); sockets.push(s); await s.opened;
      const acted = new Set();
      s.ws.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.type !== 'state' || stop) return;
        if (m.state.handNo > hand) { hand = m.state.handNo; waited = 0; }
        const me = m.state.players?.find((p) => p?.isMe), turn = `${m.state.handNo}:${m.state.turnNo}`;
        if (!me || m.state.actor !== me.id || acted.has(turn)) return;
        acted.add(turn);
        s.send({ type: 'action', tableId: m.state.id, action: token === third ? 'fold' : 'allin', handNo: m.state.handNo, turnNo: m.state.turnNo });
      });
      s.send({ type: 'join_table', tableId });
    }
    // Split pots and a short stack that keeps winning can take many hands, so only a table that stops dealing fails.
    for (; waited < 1600 && !recorded(); waited++) await sleep(25);
    stop = true;
    assert.ok(recorded() > 0, `run ${run} had a knockout`);
    assert.equal(walletPaid() - before, recorded(), `run ${run}: wallet and bounty ledger agree`);
    if (row().status === 'completed') return;
    await ok(srv.post(`/api/admin/tournaments/${id}/cancel`, { token: admin, body: {} }));
    await ok(srv.post('/api/admin/tournaments', { token: admin, body: { ...event, start_at: row().start_at } }));
  }
  assert.equal(starts.size, 1, 'every run had the same start');
});
