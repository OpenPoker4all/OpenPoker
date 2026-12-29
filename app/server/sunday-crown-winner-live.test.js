// SPDX-License-Identifier: AGPL-3.0-only
// The Sunday Crown from sign-up to the winner's certificate, with the hands really played.
// sunday-crown.test.js writes the places by hand; here the server deals them on simulated chips.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb, sleep } from './test-helpers.js';
import { enableSundayCrown } from './sunday-crown.js';

test('the player who wins the Sunday Crown at the table receives the certificate, the badge and the Hall entry', async () => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100', GGPOKER_USAGE_BILLING: 'enforce' } });
  const sockets = [];
  let db;
  try {
    const admin = await srv.login('admin', 'admin123');
    const host = (await srv.post('/api/auth/register', { body: { login: 'crown_live', nick: 'Crown Live', password: 'test-crown-live' } })).data;
    await srv.post('/api/admin/marketplace/billing/credits', { token: admin, body: { userId: host.user.id, amountCents: 2000, reference: 'crown-live-credit' } });
    assert.equal((await srv.post('/api/marketplace/billing/subscribe', { token: host.token, body: { role: 'organizer', idempotencyKey: 'crown-live-sub' } })).status, 200);
    const slug = (await srv.get('/api/marketplace/billing/me', { token: host.token })).data.casino.slug;
    const club = async () => (await srv.get('/api/tenant?slug=' + slug)).data.casino;

    db = openFixtureDb(srv.dataDir);
    enableSundayCrown(db, host.user.id, '2020-01-05');
    const [event] = (await club()).liveTournaments;
    const edition = event.start_at;
    // The hourly break would pause play when this test runs just before the hour.
    db.prepare('UPDATE tournaments SET break_len_min=0 WHERE id=?').run(event.id);

    const players = [];
    for (let i = 0; i < 3; i++) {
      const player = (await srv.post('/api/auth/guest', { body: {} })).data;
      const entry = await srv.post(`/api/tournaments/${event.id}/register`, { token: player.token, body: { invite: event.clubInvite } });
      assert.equal(entry.status, 200, JSON.stringify(entry.data));
      players.push(player);
    }
    const balances = await Promise.all(players.map((p) => srv.balance(p.token)));
    srv.makeDue(event.id);

    // Each player goes all-in every hand, so the event reaches a winner in a few hands.
    const wins = [];
    for (const player of players) {
      let seat, acted;
      for (let i = 0; i < 100 && !seat?.data?.tableId; i++) {
        seat = await srv.post(`/api/tournaments/${event.id}/play`, { token: player.token });
        if (!seat.data?.tableId) await sleep(100);
      }
      assert.ok(seat.data.tableId, JSON.stringify(seat.data));
      const sock = srv.socket(player.token); sockets.push(sock); await sock.opened;
      sock.ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'event' && msg.event.type === 'tourney_win') wins.push(msg.event);
        if (msg.type !== 'state' || !msg.state?.players) return;
        const me = msg.state.players.find((p) => p.isMe);
        const turn = `${msg.state.handNo}:${msg.state.turnNo}`;
        if (!me || msg.state.actor !== me.id || turn === acted) return;
        acted = turn;
        sock.send({ type: 'action', tableId: msg.state.id, action: 'allin', handNo: msg.state.handNo, turnNo: msg.state.turnNo });
      });
      sock.send({ type: 'join_table', tableId: seat.data.tableId });
    }

    const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(event.id).status;
    for (let i = 0; i < 900 && (status() !== 'completed' || !wins.length); i++) await sleep(100);
    assert.equal(status(), 'completed');
    assert.ok(wins.length, 'the table announces the winner');

    const winner = players.find((p) => p.user.id === wins[0].id);
    assert.ok(winner, 'the announced winner is one of the players');
    const { board, champions } = await club().then((c) => ({ board: c.crownBoard, champions: c.crownChampions }));
    const certificate = { club: wins[0].crownCertificate?.club, nick: winner.user.nick, start: edition };
    assert.ok(certificate.club, 'the winning announcement carries the certificate');
    assert.deepEqual(wins[0].crownCertificate, certificate);
    assert.deepEqual((await srv.get('/api/me/crown', { token: winner.token })).data, { wins: 1, certificates: [certificate] });
    assert.equal((await srv.get(`/api/users/${winner.user.id}/profile`, { token: host.token })).data.crownWins, 1);
    assert.deepEqual(champions, [{ nick: winner.user.nick, start: edition }]);
    assert.equal(board.places[0].nick, winner.user.nick);
    assert.deepEqual(board.places.map((row) => row.place), [1, 2, 3]);
    for (const loser of players.filter((p) => p !== winner)) {
      assert.deepEqual((await srv.get('/api/me/crown', { token: loser.token })).data, { wins: 0, certificates: [] });
    }
    // A free event: nobody paid to enter and nobody was charged while it ran.
    for (const [i, p] of players.entries()) assert.ok(await srv.balance(p.token) >= balances[i]);
  } finally {
    for (const sock of sockets) await sock.close().catch(() => {});
    db?.close();
    await srv.stop();
  }
});
