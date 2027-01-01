// SPDX-License-Identifier: AGPL-3.0-only
// Plays one seeded GG-curve catalog event to completion on an isolated real server.
// Funded test accounts register over HTTP and move all-in over WebSockets, then the
// wallet ledger is reconciled against the published prize pool.
//
//   node research/tournament-audit/gg-play-to-finish.mjs gg-masters-freezeout [players]
//
// AUDIT_PLAY_MONEY=0 runs the same event outside the Play Money format wallet (amounts in
// balance cents), the configuration an organizer-created GG event can have.
//
// Exit code 0: completed and reconciled. 1: a check failed (see "findings").
import './audit-clock.cjs';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';

const event = process.argv[2];
const players = Number(process.argv[3]) || 12;
const DEADLINE_MS = Number(process.env.AUDIT_DEADLINE_MS) || 240_000;
const FUNDS_CENTS = 100_000 * 100;
const PRIZE_KINDS = ['tourney_payout', 'tourney_win', 'tourney_deal'];
const BOUNTY_KINDS = ['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty'];
if (!event) { console.error('usage: gg-play-to-finish.mjs <event-id> [players]'); process.exit(2); }

// The isolated server shares this process's shifted clock, which starts at minute :05, so a
// short run never meets the real synchronized :55 break (covered by its own tests).
const auditClock = '--require ' + JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs', import.meta.url)));
const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '1000',
  NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') } });
const db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
db.exec('PRAGMA busy_timeout = 5000');
const api = '/api/tournaments/' + event;
const finishes = new Map();
const sockets = [], errors = [], findings = [];
let staleActions = 0;
const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(event)?.status;
let result = { event, players };
try {
  const seeded = db.prepare('SELECT * FROM tournaments WHERE id=?').get(event);
  if (!seeded) throw new Error('Unknown catalog event ' + event);
  const formatWallet = process.env.AUDIT_PLAY_MONEY !== '0';
  if (!formatWallet) db.prepare('UPDATE tournaments SET play_money=0 WHERE id=?').run(event);
  const entrants = [];
  for (let i = 0; i < players; i++) {
    const r = await srv.post('/api/auth/register', { body: { login: `ggaudit_${i}`, nick: `Audit${i}`, password: 'fixture-password-11' } });
    if (r.status !== 200) throw new Error('register account: ' + JSON.stringify(r.data));
    db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS_CENTS, r.data.user.id);
    const reg = await srv.post(api + '/register', { token: r.data.token });
    if (reg.status !== 200) throw new Error(`register entry ${i}: ${reg.status} ${JSON.stringify(reg.data)}`);
    entrants.push({ id: r.data.user.id, token: r.data.token });
  }
  // Start now with registration closed, so the field and the payout table are final.
  db.prepare('UPDATE tournaments SET start_at=?, late_reg=0 WHERE id=?').run(new Date(Date.now() - 5000).toISOString(), event);
  let lastHand = 0;
  for (const e of entrants) {
    const sock = srv.socket(e.token); sockets.push(sock); await sock.opened;
    const acted = new Set(); let assigned = null;
    sock.ws.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.type === 'tournament_finish') {
        if (m.finish.id !== e.id || m.tableId !== assigned || m.tournamentId !== event) errors.push('misdirected finish');
        finishes.set(e.id, { ...m.finish, tableId: m.tableId });
      }
      // A bot that answers a frame the server has already moved past is told so; that is the
      // race working as designed, not a fault. Count it, and keep every other error as a finding.
      if (m.type === 'error') { if (/your action was not applied/.test(m.error)) staleActions += 1; else errors.push(m.error); return; }
      if (m.type === 'table_move') { assigned = m.tableId; sock.send({ type: 'join_table', tableId: m.tableId }); return; }
      const st = m.state;
      if (m.type !== 'state' || !st?.tournament || st.id !== assigned) return;
      lastHand = Math.max(lastHand, Number(st.handNo) || 0);
      const key = [st.id, st.handNo, st.turnNo].join(':');
      if (st.actor === e.id && !acted.has(key)) {
        acted.add(key);
        sock.send({ type: 'action', action: 'allin', tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
      }
    });
    let play;
    for (let attempt = 0; attempt < 40; attempt++) {
      play = await srv.post(api + '/play', { token: e.token });
      if (play.status === 200) break;
      await sleep(500);
    }
    if (play.status !== 200) throw new Error(`play ${e.id}: ${play.status} ${JSON.stringify(play.data)}`);
    assigned = play.data.tableId; sock.send({ type: 'join_table', tableId: assigned });
  }
  const started = Date.now();
  while (Date.now() - started < DEADLINE_MS && status() !== 'completed') await sleep(250);

  const final = db.prepare('SELECT * FROM tournaments WHERE id=?').get(event);
  const tx = db.prepare('SELECT user_id, kind, amount, currency FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
  const sum = kinds => tx.filter(x => kinds.includes(x.kind)).reduce((s, x) => s + x.amount, 0);
  const byKind = {};
  for (const x of tx) byKind[`${x.kind}/${x.currency}`] = (byKind[`${x.kind}/${x.currency}`] || 0) + x.amount;
  const detail = (await srv.get(api)).data;
  if (event === 'gg-bounty-hunters-pko' && final.status === 'completed') {
    // Includes clients whose table has already broken. Check the original sockets before reconnecting.
    const losers = detail.players.filter(p => p.rank > 1);
    result.personalFinishes = finishes.size;
    for (const p of losers) {
      const finish = finishes.get(p.id);
      const refund = tx.find(x => x.kind === 'bubble_protection' && x.user_id === p.id)?.amount || 0;
      if (finish?.place !== p.rank || finish.payout !== p.payout || (finish.bountyWon || 0) !== p.bounty ||
          (finish.bubbleRefund || 0) !== refund) findings.push('incorrect personal result for place ' + p.rank);
    }
    const bubble = losers.find(p => tx.some(x => x.kind === 'bubble_protection' && x.user_id === p.id));
    if (bubble && finishes.has(bubble.id)) {
      const socket = srv.socket(entrants.find(e => e.id === bubble.id).token);
      sockets.push(socket);
      await socket.opened;
      socket.send({ type: 'join_table', tableId: finishes.get(bubble.id).tableId });
      const restored = await socket.nextType('tournament_finish');
      result.restoredRefund = restored.finish.bubbleRefund;
    }
  }
  const publishedPool = Number(detail?.prizePool ?? detail?.tournament?.prizePool);
  const prizes = sum(PRIZE_KINDS), bounties = sum(BOUNTY_KINDS);
  const negative = db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get().n;
  result = { ...result, status: final.status, mode: final.mode, hands: lastHand, seconds: Math.round((Date.now() - started) / 1000),
    publishedPool, prizes, bounties, entries: tx.filter(x => x.kind === 'tourney_buyin').length, byKind, errors: [...new Set(errors)], staleActions };

  if (final.status !== 'completed') {
    // Keep the stuck room for diagnosis: flights, stacks and the finished list.
    const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state;
    result.stuckRoom = saved ? JSON.parse(saved) : null;
  }
  if (final.status !== 'completed') findings.push(`did not complete within ${DEADLINE_MS / 1000}s (status ${final.status}, last hand ${lastHand})`);
  // A satellite winner's zero-amount marker carries no money and is not a currency finding.
  const moved = tx.filter(x => x.amount !== 0);
  if (formatWallet && moved.some(x => !['PLAY', 'TICKET'].includes(x.currency))) findings.push('a non-Play-Money ledger entry was written: ' + [...new Set(moved.map(x => x.currency))].join(','));
  if (negative) findings.push(`${negative} account(s) ended with a negative balance`);
  if (result.errors.length) findings.push('socket errors: ' + result.errors.join(' | '));
  const paysCash = final.status === 'completed' && final.mode !== 'SATELLITE' && final.phase_type !== 'day1';
  if (paysCash && Number.isFinite(publishedPool) && prizes !== publishedPool)
    findings.push(`placement prizes ${prizes} differ from the published pool ${publishedPool}`);
  if (paysCash && !tx.some(x => x.kind === 'tourney_win')) findings.push('no winner prize entry');
  // Player-funded bounties are conserved: every entry's bounty share is paid out exactly once.
  // Ocean KO multiplies each bounty by a drawn multiplier, so its total is not fixed.
  const funded = result.entries * (Number(final.bounty) || 0);
  if (paysCash && ['BOUNTY', 'MYSTERY'].includes(final.mode) && final.bounty_variant !== 'ocean_ko' && bounties !== funded)
    findings.push(`bounty credits ${bounties} differ from the ${funded} funded by ${result.entries} entries`);
} catch (err) {
  findings.push('audit aborted: ' + err.message);
} finally {
  await Promise.all(sockets.map(s => s.close().catch(() => {})));
  db.close(); await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true });
}
result.findings = findings;
if (process.env.REPLAY_PATH) fs.writeFileSync(process.env.REPLAY_PATH, JSON.stringify(result, null, 1));
console.log(JSON.stringify(result));
process.exit(findings.length ? 1 : 0);
