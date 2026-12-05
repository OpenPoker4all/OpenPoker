import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

test('GGPoker tournament catalog, BB-ante structure, rebuy/addon, N-stack, deal & cancel HTTP flows work end-to-end', async () => {
  const srv = await startServer();
  try {
    // 1. All 15 seeded GGPoker formats appear in GET /api/tournaments
    const listRes = await srv.get('/api/tournaments');
    assert.equal(listRes.status, 200);
    const ids = new Set(listRes.data.tournaments.map((t) => t.id));
    for (const id of [
      'gg-daily-guarantees-nlh',
      'gg-bounty-hunters-pko',
      'gg-ocean-ko-nlh',
      'gg-mystery-bounty-main',
      'gg-phoenix-rebuy',
      'gg-nstack-3',
      'gg-masters-freezeout',
      'gg-omaholic-plo-pko',
      'gg-shootout-6max',
      'gg-daily-flipout',
      'gg-weekender-day1a',
      'gg-weekender-final',
      'gg-step1-aof-shootout',
      'gg-multi-seat-sat',
      'gg-survival-bounty',
    ]) {
      assert.ok(ids.has(id), `catalog missing ${id}`);
    }

    // 2. Detail view exposes 40-level BB-ante structure, synchronized :55 break & GG payout ladder
    const detail = await srv.get('/api/tournaments/gg-daily-guarantees-nlh');
    assert.equal(detail.status, 200);
    assert.equal(detail.data.structure.length, 40);
    assert.equal(detail.data.structure[1].anteMode, 'bb');
    assert.equal(detail.data.structure[1].ante, detail.data.structure[1].bb);
    assert.ok(detail.data.nextBreak, 'synchronized hourly break reported');

    // 3. Register two users & test Phoenix Rebuy + Add-On end-to-end
    const u1 = await srv.post('/api/auth/register', { body: { login: 'gg_player1', nick: 'GGPlayer1', password: 'Password123!' } });
    const u2 = await srv.post('/api/auth/register', { body: { login: 'gg_player2', nick: 'GGPlayer2', password: 'Password123!' } });
    assert.equal(u1.status, 200);
    assert.equal(u2.status, 200);
    const admin = await srv.login('admin', 'admin123');
    // Review #1: fund both users with 50,000 Play Money (the single canonical wallet)
    assert.equal((await srv.post(`/api/admin/users/${u1.data.user.id}`, { token: admin, body: { action: 'set', play_chips: 50000 } })).status, 200);
    assert.equal((await srv.post(`/api/admin/users/${u2.data.user.id}`, { token: admin, body: { action: 'set', play_chips: 50000 } })).status, 200);

    const reg1 = await srv.post('/api/tournaments/gg-phoenix-rebuy/register', { token: u1.data.token });
    assert.equal(reg1.status, 200);
    const reg2 = await srv.post('/api/tournaments/gg-phoenix-rebuy/register', { token: u2.data.token });
    assert.equal(reg2.status, 200);

    srv.makeDue('gg-phoenix-rebuy');
    const play1 = await srv.post('/api/tournaments/gg-phoenix-rebuy/play', { token: u1.data.token });
    assert.equal(play1.status, 200);
    assert.ok(play1.data.tableId);

    const chipsBeforeRebuy = (await srv.get('/api/me', { token: u1.data.token })).data.user.play_chips;
    assert.equal(chipsBeforeRebuy, 50000 - 550, 'registration charged the 500 + 50 entry in whole Play Money');
    const rebuy = await srv.post('/api/tournaments/gg-phoenix-rebuy/rebuy', { token: u1.data.token });
    assert.equal(rebuy.status, 200);
    assert.equal(rebuy.data.rebuysUsed, 1);
    const chipsAfterRebuy = (await srv.get('/api/me', { token: u1.data.token })).data.user.play_chips;
    assert.equal(chipsBeforeRebuy - chipsAfterRebuy, 500, 'the rebuy charged exactly its 500 cost');

    // Review #1: verify PLAY wallet (not USD balance) was debited for registration & rebuy
    const meAfterRebuy = await srv.get('/api/me', { token: u1.data.token });
    assert.equal(meAfterRebuy.status, 200);
    assert.ok(meAfterRebuy.data.user.play_chips < 50000, 'PLAY wallet debited for Play Money GG event');

    // Review #5: /addon must be rejected outside the add-on break (409)
    const addonEarly = await srv.post('/api/tournaments/gg-phoenix-rebuy/addon', { token: u1.data.token });
    assert.equal(addonEarly.status, 409, 'add-on rejected outside add-on break');

    // The table socket must not sell this GG-priced event's reloads at the legacy price.
    const sock = srv.socket(u1.data.token);
    await sock.opened;
    for (const type of ['addon', 'rebuy']) {
      sock.send({ type, tableId: play1.data.tableId, idempotencyKey: `gg-ws-${type}` });
      const refused = await sock.nextType('error');
      assert.match(refused.error, /tournament rebuy and add-on controls/);
    }
    await sock.close();
    const meAfterSocket = await srv.get('/api/me', { token: u1.data.token });
    assert.equal(meAfterSocket.data.user.play_chips, meAfterRebuy.data.user.play_chips, 'socket reload attempts charge nothing');

    // 4. N-Stack: register, play, deploy 1 reserve stack manually
    assert.equal((await srv.post('/api/tournaments/gg-nstack-3/register', { token: u1.data.token })).status, 200);
    // The second player chooses to start with two of the three stacks in play.
    for (const startStacks of [0, 4, 1.5, 'two']) {
      const refused = await srv.post('/api/tournaments/gg-nstack-3/register', { token: u2.data.token, body: { startStacks } });
      assert.equal(refused.status, 400, `startStacks ${startStacks} is not a choice`);
    }
    assert.equal((await srv.post('/api/tournaments/gg-nstack-3/register', { token: u2.data.token, body: { startStacks: 2 } })).status, 200);
    srv.makeDue('gg-nstack-3');
    assert.equal((await srv.post('/api/tournaments/gg-nstack-3/play', { token: u1.data.token })).status, 200);
    const addStack = await srv.post('/api/tournaments/gg-nstack-3/add-stack', { token: u1.data.token, body: { count: 1 } });
    assert.equal(addStack.status, 200);
    assert.equal(addStack.data.reserveStacks, 1);
    assert.equal((await srv.post('/api/tournaments/gg-nstack-3/play', { token: u2.data.token })).status, 200);
    const lastStack = await srv.post('/api/tournaments/gg-nstack-3/add-stack', { token: u2.data.token, body: { count: 1 } });
    assert.equal(lastStack.status, 200);
    assert.equal(lastStack.data.reserveStacks, 0, 'two stacks were in play from the start, so one was left');
    // A hand is running, so a blind may already be out of each stack.
    assert.ok(Math.abs(addStack.data.stack - 20_000) <= 200, `two stacks in play, got ${addStack.data.stack}`);
    assert.ok(Math.abs(lastStack.data.stack - 30_000) <= 200, `all three stacks in play, got ${lastStack.data.stack}`);

    // Review #7: Day 2 Final Phase blocks direct registration & unqualified play (403)
    const directDay2 = await srv.post('/api/tournaments/gg-weekender-final/register', { token: u1.data.token });
    assert.equal(directDay2.status, 403, 'direct Day 2 registration blocked');
    const playDay2 = await srv.post('/api/tournaments/gg-weekender-final/play', { token: u1.data.token });
    assert.equal(playDay2.status, 403, 'unqualified Day 2 play blocked');

    // 5. Admin cancel with GGPoker refund schedule (before start -> full buyin + fee)
    assert.equal((await srv.post('/api/tournaments/gg-shootout-6max/register', { token: u2.data.token })).status, 200);
    const cancel = await srv.post('/api/admin/tournaments/gg-shootout-6max/cancel', { token: admin });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.data.refunded, 1);
    assert.equal(cancel.data.refunds[0].totalRefund, 1080);
  } finally {
    await srv.stop();
  }
});

test('the deal details of a private tournament are hidden from players who are not in it', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const outsider = await srv.post('/api/auth/register', { body: { login: 'deal_outsider', nick: 'Outsider', password: 'secret12' } });
    assert.equal(outsider.status, 200);
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: 'private-deal', name: 'Private Deal', mode: 'STANDARD', buyin: 0, fee: 0, gtd: 0, status: 'registering', max_players: 9,
      starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1, start_at: new Date(Date.now() + 3_600_000).toISOString(),
    } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try { db.prepare('UPDATE tournaments SET private=1, owner_id=1 WHERE id=?').run('private-deal'); } finally { db.close(); }

    const hidden = await srv.get('/api/tournaments/private-deal/deal', { token: outsider.data.token });
    assert.equal(hidden.status, 404, 'an outsider learns nothing, not even that there is no room');
    const posted = await srv.post('/api/tournaments/private-deal/deal', { token: outsider.data.token, body: { action: 'request' } });
    assert.equal(posted.status, 404);
    const open = await srv.get('/api/tournaments/gg-masters-freezeout/deal', { token: outsider.data.token });
    assert.equal(open.status, 409, 'a public event answers as before: no room is running');
  } finally { await srv.stop(); }
});
