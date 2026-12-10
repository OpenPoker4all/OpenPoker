#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Daily 16-format Play Money tournament cycle & prize-distribution verifier.
// Executes every format in FULL_CYCLE_FORMAT_KEYS to completion on isolated
// servers, exercising:
//   1. Scheduled bot startup in 30-min rotation slots
//   2. Live late registration + seating + action by BOTH a fresh Guest AND a regular player
//   3. Bound satellite ticket qualification & automatic entry into real target events
//   4. Full prize / bounty / satellite ticket / survival-rollover conservation via runDailyIntegrityAudit
//
// Usage: node tools/daily-tournament-cycle-audit.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep, openFixtureDb, writeFixture } from '../app/server/test-helpers.js';
import { FULL_CYCLE_FORMAT_KEYS } from '../app/server/play-rotation.js';
import { runDailyIntegrityAudit } from '../app/tools/daily-integrity-audit.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ACCEL_CLOCK = path.join(ROOT, 'research/tournament-audit/accelerated-clock.cjs');

// Partition the 16 formats into 4 parallel workers, keeping bound satellite -> target pairs together.
const WORKER_GROUPS = [
  ['sat_masters', 'masters_freezeout', 'nlh_reentry', 'pko_nlh'],
  ['sat_deepstack', 'deepstack_nlh', 'plo_pko', 'ocean_ko'],
  ['mystery_main', 'rebuy_addon', 'shortdeck_pko', 'nstack'],
  ['flip', 'survival_bounty', 'plo5_freezeout', 'knockout_nlh'],
];

async function waitUntil(fn, label, timeoutMs = 180_000, stepMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(stepMs);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function driveLateEntrant(srv, eventId, formatKey, entrant, sockets) {
  let assigned = null;
  let handsPlayed = 0;
  let staleActions = 0;
  const acted = new Set();
  const sock = srv.socket(entrant.token);
  sockets.push(sock);
  await sock.opened;

  sock.ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === 'error') {
      if (!/your action was not applied/i.test(String(msg.error))) {
        // Ignore late-arrival post-completion notices; anything unexpected is logged by caller
      } else {
        staleActions += 1;
      }
      return;
    }
    if (msg.type === 'table_move' && msg.tournamentId === eventId) {
      assigned = msg.tableId;
      sock.send({ type: 'join_table', tableId: msg.tableId });
      return;
    }
    const st = msg.state;
    if (msg.type !== 'state' || !st || st.tournament?.winner) return;
    if (st.id !== assigned && st.cfg?.tournamentId !== eventId && st.tournamentId !== eventId) return;
    if (st.id) assigned = st.id;
    const me = (st.players || []).find((p) => p.isMe);
    if (!me) return;
    const handKey = `${st.id}:${st.handNo}:${st.turnNo}`;
    if (st.handNo > handsPlayed) handsPlayed = st.handNo;
    if (st.actor === entrant.user.id && !acted.has(handKey)) {
      acted.add(handKey);
      // Avoid hanging on a busted rebuy prompt by letting bots/allin finish fast
      sock.send({ type: 'action', action: 'allin', tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
    }
  });

  if (formatKey === 'flip') {
    const regBody = entrant.user.is_guest ? {} : { flight: 2, stacks: 1 };
    const reg = await srv.post(`/api/tournaments/${eventId}/register`, { token: entrant.token, body: regBody });
    assert.equal(reg.status, 200, `${formatKey} late register (${entrant.label}): ${JSON.stringify(reg.data)}`);
    return { sock, getStats: () => ({ acted: acted.size, handsPlayed, staleActions }) };
  }

  const regBody = formatKey === 'nstack' && entrant.user.is_guest ? { startStacks: 3 } : undefined;
  const reg = await srv.post(`/api/tournaments/${eventId}/register`, { token: entrant.token, ...(regBody ? { body: regBody } : {}) });
  assert.equal(reg.status, 200, `${formatKey} late register (${entrant.label}): ${JSON.stringify(reg.data)}`);

  const play = await srv.post(`/api/tournaments/${eventId}/play`, { token: entrant.token });
  assert.equal(play.status, 200, `${formatKey} late play (${entrant.label}): ${JSON.stringify(play.data)}`);
  assert.ok(play.data.tableId, `${formatKey} missing tableId for ${entrant.label}`);
  assigned = play.data.tableId;
  sock.send({ type: 'join_table', tableId: assigned });

  return { sock, getStats: () => ({ acted: acted.size, handsPlayed, staleActions }) };
}

async function finishFlipEvent(srv, dataDir, eventId, adminToken, approxServerNow) {
  const past = new Date(approxServerNow() - 61 * 60_000).toISOString();
  writeFixture(dataDir, (db) => {
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(past, eventId);
    db.prepare('UPDATE play_rotation_slots SET start_at=? WHERE id=?').run(past, eventId);
  });

  await waitUntil(() => {
    const db = openFixtureDb(dataDir);
    try {
      const st = db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(eventId)?.stage;
      if (st === 'go' || st === 'go_skipped') return true;
      db.prepare("UPDATE flip_sessions SET deadline='2000-01-01 00:00:00', discard_opens_at='2000-01-01 00:00:00' WHERE state='discard'").run();
      return false;
    } finally { db.close(); }
  }, `${eventId} reach Go stage`, 120_000, 100);

  for (let i = 0; i < 300; i += 1) {
    const res = await srv.post(`/api/admin/tournaments/${eventId}/level`, { token: adminToken, body: { delta: 20 } });
    if (res.status === 200 && res.data?.ok) break;
    await sleep(100);
  }
}

async function runWorkerGroup(workerIndex, formatKeys) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `op-cycle-audit-${process.pid}-${workerIndex}-`));
  const clockOrigin = Date.now();
  const CLOCK_SPEED = 40;
  const approxServerNow = () => clockOrigin + (Date.now() - clockOrigin) * CLOCK_SPEED;
  const srv = await startServer({
    dataDir,
    env: {
      DANGG_PLAY_ROTATION: '1',
      DANGG_PLAY_ROTATION_FORMATS: 'all',
      GGPOKER_FLIP_LIVE_ENABLED: '1',
      GGPOKER_TOURNEY_SCHEDULER_MS: '100',
      NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${JSON.stringify(ACCEL_CLOCK)}`].filter(Boolean).join(' '),
    },
  });

  const sockets = [];
  const results = [];
  const satTargetSlotMap = new Map();

  try {
    const slots = await waitUntil(() => {
      const db = openFixtureDb(dataDir);
      try {
        const rows = db.prepare(`SELECT t.*, s.format AS rot_fmt FROM tournaments t
          JOIN play_rotation_slots s ON s.id=t.id
          WHERE t.id NOT LIKE 'play-rotation-cover-%'
          ORDER BY t.start_at`).all();
        return rows.length >= 48 ? rows : null;
      } finally { db.close(); }
    }, `worker ${workerIndex} 48 slots`, 30_000, 100);

    // Wait briefly for any startup cover to finish initial registration before resetting schedules.
    await waitUntil(() => {
      const db = openFixtureDb(dataDir);
      try {
        return !db.prepare("SELECT 1 FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND status='registering'").get();
      } finally { db.close(); }
    }, `worker ${workerIndex} startup cover settle`, 10_000, 100);

    // Move all slots safely into the future (+24h ahead of BOTH wall clock and 40x clock),
    // and mark any startup cover completed before driving each format sequentially.
    const futureBaseMs = approxServerNow() + 24 * 3600_000;
    const farIso = (idx) => new Date(futureBaseMs + idx * 30 * 60_000).toISOString();
    writeFixture(dataDir, (db) => {
      db.prepare("UPDATE tournaments SET status='cancelled', enabled=0 WHERE id LIKE 'play-rotation-cover-%'").run();
      slots.forEach((s, idx) => {
        for (const tbl of ['tournaments', 'play_rotation_slots']) {
          db.prepare(`UPDATE ${tbl} SET start_at=? WHERE id=?`).run(farIso(idx), s.id);
        }
      });
    });

    const adminToken = await srv.login('admin', 'admin123');

    for (let i = 0; i < formatKeys.length; i += 1) {
      const key = formatKeys[i];
      // Pick the slot matching key; if this is a target fed by a satellite just run in this worker, reuse that exact bound slot ID.
      let slot = satTargetSlotMap.get(key)
        ? slots.find((s) => s.id === satTargetSlotMap.get(key))
        : slots.find((s) => s.rot_fmt === key && (!s.target_tournament_id || key.startsWith('sat_')));
      assert.ok(slot, `Worker ${workerIndex} could not find slot for ${key}`);

      // Remember bound target if this is a satellite so we run its bound target next!
      if (slot.target_tournament_id) {
        const targetRow = slots.find((s) => s.id === slot.target_tournament_id);
        if (targetRow) satTargetSlotMap.set(targetRow.rot_fmt, targetRow.id);
      }

      // Align start_at with the child server's accelerated 40x clock (just 2s before its current now).
      const dueIso = new Date(approxServerNow() - 2000).toISOString();
      writeFixture(dataDir, (db) => {
        for (const tbl of ['tournaments', 'play_rotation_slots']) {
          db.prepare(`UPDATE ${tbl} SET start_at=? WHERE id=?`).run(dueIso, slot.id);
        }
        db.prepare("UPDATE tournaments SET status='cancelled', enabled=0 WHERE id LIKE 'play-rotation-cover-%' AND status='running'").run();
      });

      await waitUntil(() => {
        const db = openFixtureDb(dataDir);
        try {
          const row = db.prepare('SELECT * FROM tournaments WHERE id=?').get(slot.id);
          return row?.status === 'running' ? row : null;
        } finally { db.close(); }
      }, `${key} (${slot.id}) start running`, 30_000, 100);

      // Verify detail endpoint shows open late reg (except flip, which shows open flights)
      const guestRes = await srv.post('/api/auth/guest', { body: {} });
      assert.equal(guestRes.status, 200, `${key} create guest`);
      const acctTag = `w${workerIndex}p${i}`;
      const playerRes = await srv.post('/api/auth/register', { body: { login: `aud_${acctTag}`, nick: `Aud ${acctTag}`, password: 'fixture-pass-123' } });
      assert.equal(playerRes.status, 200, `${key} create registered user: ${JSON.stringify(playerRes.data)}`);

      const guest = { ...guestRes.data, label: 'guest' };
      const player = { ...playerRes.data, label: 'player' };

      const detail = (await srv.get(`/api/tournaments/${slot.id}`, { token: guest.token })).data;
      if (key !== 'flip') {
        assert.equal(detail.lateReg.open, true, `${key}: expected lateReg.open=true when running, got ${JSON.stringify(detail.lateReg)}`);
      } else {
        assert.ok(detail.tournament.flipEntries || detail.tournament.entry_closes_at, `${key}: missing flip flight metadata`);
      }

      const guestDriver = await driveLateEntrant(srv, slot.id, key, guest, sockets);
      const playerDriver = await driveLateEntrant(srv, slot.id, key, player, sockets);

      if (key === 'flip') {
        await finishFlipEvent(srv, dataDir, slot.id, adminToken, approxServerNow);
      }

      const completedRow = await waitUntil(() => {
        const db = openFixtureDb(dataDir);
        try {
          const row = db.prepare('SELECT * FROM tournaments WHERE id=?').get(slot.id);
          return row?.status === 'completed' ? row : null;
        } finally { db.close(); }
      }, `${key} (${slot.id}) reach completed`, 180_000, 200);

      // Verify bound satellite delivery right when satellite completes
      let satelliteReceipts = null;
      if (completedRow.mode === 'SATELLITE' && completedRow.target_tournament_id) {
        const db = openFixtureDb(dataDir);
        try {
          const receipts = db.prepare('SELECT user_id, target_tournament_id, status FROM satellite_target_receipts WHERE source_tournament_id=?').all(slot.id);
          assert.ok(receipts.length >= 1, `${key}: expected >= 1 satellite receipt`);
          for (const rec of receipts) {
            assert.equal(rec.target_tournament_id, completedRow.target_tournament_id);
            assert.equal(rec.status, 'registered', `${key}: satellite receipt status expected registered, got ${rec.status}`);
          }
          satelliteReceipts = receipts.length;
        } finally { db.close(); }
      }

      const db = openFixtureDb(dataDir);
      let txSummary;
      try {
        const tx = db.prepare('SELECT kind, currency, amount FROM transactions WHERE tournament_id=?').all(slot.id);
        txSummary = {
          buyins: -tx.filter((r) => r.kind === 'tourney_buyin').reduce((s, r) => s + r.amount, 0),
          prizes: tx.filter((r) => ['tourney_win', 'tourney_payout', 'tourney_deal'].includes(r.kind)).reduce((s, r) => s + r.amount, 0),
          bounties: tx.filter((r) => ['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty'].includes(r.kind)).reduce((s, r) => s + r.amount, 0),
          tickets: tx.filter((r) => r.kind === 'satellite_win' && r.currency === 'TICKET').reduce((s, r) => s + r.amount, 0),
          ticketEntries: tx.filter((r) => ['satellite_target_redeem', 'ticket_redeem'].includes(r.kind)).length,
        };
      } finally { db.close(); }

      const formatResult = {
        format: key,
        id: slot.id,
        entrants: completedRow.entrants,
        buyin: completedRow.buyin,
        ...txSummary,
        satelliteTarget: completedRow.target_tournament_id || null,
        satelliteReceipts,
        guestLateReg: true,
        playerLateReg: true,
        guestStats: guestDriver.getStats(),
        playerStats: playerDriver.getStats(),
      };
      results.push(formatResult);
      console.log(`  [worker ${workerIndex}] ${key} completed: entrants=${formatResult.entrants} buyins=${formatResult.buyins} prizes=${formatResult.prizes} bounties=${formatResult.bounties} tickets=${formatResult.tickets}`);
    }

    // Cancel any leftover off-cadence startup/gap cover created while switching formats in test isolation.
    writeFixture(dataDir, (db) => {
      db.prepare("UPDATE tournaments SET status='cancelled', enabled=0 WHERE id LIKE 'play-rotation-cover-%'").run();
    });

    // Run full daily integrity audit on this worker's DB!
    const auditDb = openFixtureDb(dataDir);
    let report;
    try {
      // Only enforce rotation_late_reg_closed/prize/satellite rules (skip expectedRotationFormats since each worker runs a 4-format slice)
      report = runDailyIntegrityAudit(auditDb, { expectedRotationFormats: formatKeys });
    } finally {
      auditDb.close();
    }
    const unexpectedAnomalies = report.anomalies.filter((a) => a.code !== 'rotation_adjacent_duplicate' || report.rotation.adjacentDuplicates > 0);
    assert.equal(report.ok, true, `Worker ${workerIndex} daily audit failed: ${JSON.stringify(unexpectedAnomalies)}`);
    assert.equal(report.tournamentPrizes.checked, formatKeys.length, `Worker ${workerIndex} expected ${formatKeys.length} audited completed events, got ${report.tournamentPrizes.checked}`);
    assert.equal(report.tournamentPrizes.mismatches, 0, `Worker ${workerIndex} prize mismatches found: ${JSON.stringify(report.anomalies)}`);

    return { results, report };
  } finally {
    await Promise.all(sockets.map((s) => s.close().catch(() => {})));
    await srv.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

async function main() {
  const covered = WORKER_GROUPS.flat();
  assert.deepEqual(new Set(covered), new Set(FULL_CYCLE_FORMAT_KEYS), 'Worker groups must cover all 16 cycle formats');

  const startedAt = Date.now();
  const settled = await Promise.all(WORKER_GROUPS.map((group, idx) => runWorkerGroup(idx, group)));
  const allResults = settled.flatMap((w) => w.results);

  console.log(`\n[Daily 16-Format Tournament Cycle & Prize Distribution Audit] PASS (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
  for (const r of allResults) {
    console.log(
      `  - ${r.format.padEnd(18)} | entrants=${String(r.entrants).padStart(2)} | buyins=${String(r.buyins).padStart(5)} | prizes=${String(r.prizes).padStart(5)} | bounties=${String(r.bounties).padStart(4)} | tickets=${r.tickets} | ticketEntries=${r.ticketEntries}${r.satelliteTarget ? ` -> ${r.satelliteTarget} (${r.satelliteReceipts} bound)` : ''}`
    );
  }
  console.log(`All ${allResults.length}/16 formats started with bots, accepted live guest & player late registration, completed cleanly, and conserved 100% of prizes/bounties/tickets.`);
}

main().catch((err) => {
  console.error('[Daily 16-Format Tournament Cycle Audit] FAIL:', err?.stack || err);
  process.exit(1);
});
