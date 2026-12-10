#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Deterministic daily integrity audit for OpenPlayers Play Money & Organizer economies.
// Checks: table coverage across every game tab, hands/pots/burned-rake math,
// 30-minute recurring tournament health, and wallet non-negativity.

import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const REQUIRED_PLAY_GAMES = [
  'holdem', 'omaha', 'omaha5', 'omaha6',
  'shortdeck', 'aof', 'rush', 'rushplo', 'spingold',
];

export function defaultAuditDbPath() {
  if (process.env.GGPOKER_DB) return process.env.GGPOKER_DB;
  const dataDir = process.env.GGPOKER_DATA || path.resolve(__dirname, '../server/data');
  return path.join(dataDir, 'ggpoker.db');
}

export function runDailyIntegrityAudit(db, { nowMs = Date.now(), windowHours = 24 } = {}) {
  const anomalies = [];
  const sinceIso = new Date(nowMs - windowHours * 3600_000).toISOString();
  const staleRunningIso = new Date(nowMs - 12 * 3600_000).toISOString();
  const overdueStartIso = new Date(nowMs - 15 * 60_000).toISOString();

  const hasTable = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));

  // 1. Play Money cash table coverage across every Lobby tab
  const tableCoverage = {};
  if (hasTable('tables')) {
    const rows = db.prepare('SELECT game, COUNT(*) n FROM tables WHERE COALESCE(enabled,1)=1 AND COALESCE(private,0)=0 AND COALESCE(chip_economy,0)=0 GROUP BY game').all();
    for (const r of rows) tableCoverage[r.game] = Number(r.n);
    for (const game of REQUIRED_PLAY_GAMES) {
      if (!tableCoverage[game]) {
        anomalies.push({ code: 'missing_play_game_tables', severity: 'error', detail: `No enabled public Play Money tables for game "${game}".` });
      }
    }
  } else {
    anomalies.push({ code: 'missing_tables_schema', severity: 'error', detail: 'tables schema not found.' });
  }

  // 2. Hands, pots, winners & burned rake math (last windowHours, using julianday for SQLite datetime/ISO parity)
  const handsStats = { checked: 0, totalPot: 0, totalRakeBurned: 0, badMath: 0 };
  if (hasTable('hands')) {
    const hands = db.prepare('SELECT id, table_id, pot, result, created_at FROM hands WHERE julianday(created_at) >= julianday(?)').all(sinceIso);
    handsStats.checked = hands.length;
    for (const h of hands) {
      let parsed = null;
      if (h.result) {
        try {
          parsed = JSON.parse(h.result);
        } catch {
          handsStats.badMath++;
          anomalies.push({ code: 'invalid_hand_result_json', severity: 'error', detail: `Hand #${h.id}: malformed result JSON` });
          continue;
        }
      }
      const pot = Number(h.pot ?? parsed?.pot ?? 0);
      const rake = Number(parsed?.rake ?? 0);
      if (!Number.isFinite(pot) || pot < 0 || !Number.isFinite(rake) || rake < 0 || rake > pot) {
        handsStats.badMath++;
        anomalies.push({ code: 'invalid_hand_pot_or_rake', severity: 'error', detail: `Hand #${h.id} (${h.table_id}): pot=${pot}, rake=${rake}` });
        continue;
      }
      handsStats.totalPot += pot;
      handsStats.totalRakeBurned += rake;
      const winners = Array.isArray(parsed?.winners) ? parsed.winners : null;
      if (winners) {
        const paid = winners.reduce((s, w) => s + (Number(w.amount) || 0), 0);
        if (paid > pot - rake + 1) {
          handsStats.badMath++;
          anomalies.push({ code: 'hand_overpaid', severity: 'error', detail: `Hand #${h.id}: winners paid ${paid} > pot(${pot}) - rake(${rake})` });
        }
      }
    }
  }

  // 3. Tournament lifecycle health (open / running / finished)
  const tournamentsStats = { registering: 0, running: 0, completed24h: 0, stuckRunning: 0, overdueRegistering: 0 };
  if (hasTable('tournaments')) {
    const counts = db.prepare('SELECT status, COUNT(*) n FROM tournaments WHERE COALESCE(enabled,1)=1 GROUP BY status').all();
    for (const c of counts) {
      if (c.status === 'registering') tournamentsStats.registering = Number(c.n);
      if (c.status === 'running') tournamentsStats.running = Number(c.n);
    }
    const completed = db.prepare("SELECT COUNT(*) n FROM tournaments WHERE status='completed' AND julianday(start_at) >= julianday(?)").get(sinceIso);
    tournamentsStats.completed24h = Number(completed?.n || 0);

    const stuck = db.prepare("SELECT id, name, start_at FROM tournaments WHERE status='running' AND COALESCE(enabled,1)=1 AND julianday(start_at) < julianday(?)").all(staleRunningIso);
    tournamentsStats.stuckRunning = stuck.length;
    for (const s of stuck) {
      anomalies.push({ code: 'stuck_running_tournament', severity: 'warn', detail: `Tournament ${s.id} ("${s.name}") running since ${s.start_at}.` });
    }

    const overdue = db.prepare("SELECT id, name, start_at, entrants FROM tournaments WHERE status='registering' AND COALESCE(enabled,1)=1 AND entrants >= 2 AND julianday(start_at) < julianday(?)").all(overdueStartIso);
    tournamentsStats.overdueRegistering = overdue.length;
    for (const o of overdue) {
      anomalies.push({ code: 'overdue_registering_tournament', severity: 'error', detail: `Tournament ${o.id} ("${o.name}") has ${o.entrants} entrants but did not start after ${o.start_at}.` });
    }
  }

  // 4. Wallet non-negativity (Play Money + Organizer Cash Chips)
  const walletStats = { negativePlayUsers: 0, negativeChipAccounts: 0 };
  if (hasTable('users')) {
    walletStats.negativePlayUsers = Number(db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get()?.n || 0);
    if (walletStats.negativePlayUsers > 0) {
      anomalies.push({ code: 'negative_play_balance', severity: 'error', detail: `${walletStats.negativePlayUsers} user(s) have negative Play Money balance.` });
    }
  }
  if (hasTable('organizer_chip_accounts')) {
    walletStats.negativeChipAccounts = Number(db.prepare('SELECT COUNT(*) n FROM organizer_chip_accounts WHERE balance < 0').get()?.n || 0);
    if (walletStats.negativeChipAccounts > 0) {
      anomalies.push({ code: 'negative_cash_chip_account', severity: 'error', detail: `${walletStats.negativeChipAccounts} organizer chip account(s) have negative balance.` });
    }
  }

  const errors = anomalies.filter((a) => a.severity === 'error');
  return {
    ok: errors.length === 0,
    checkedAt: new Date(nowMs).toISOString(),
    windowHours,
    tableCoverage,
    hands: handsStats,
    tournaments: tournamentsStats,
    wallets: walletStats,
    anomalies,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const dbPathArg = args.find((a) => !a.startsWith('--'));
  const dbPath = dbPathArg || defaultAuditDbPath();
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    const report = runDailyIntegrityAudit(db);
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[OpenPlayers Daily Integrity Audit] ${report.ok ? 'PASS' : 'FAIL'} (${report.checkedAt})`);
      console.log(`  Hands (24h): ${report.hands.checked} checked · pot=${report.hands.totalPot} · rakeBurned=${report.hands.totalRakeBurned} · badMath=${report.hands.badMath}`);
      console.log(`  Tournaments: registering=${report.tournaments.registering} · running=${report.tournaments.running} · completed24h=${report.tournaments.completed24h} · stuck=${report.tournaments.stuckRunning}`);
      console.log(`  Wallets: negativePlay=${report.wallets.negativePlayUsers} · negativeCashChips=${report.wallets.negativeChipAccounts}`);
      if (report.anomalies.length) {
        console.log('  Anomalies:');
        for (const a of report.anomalies) console.log(`    - [${a.severity}] ${a.code}: ${a.detail}`);
      }
    }
    process.exit(report.ok ? 0 : 1);
  } finally {
    db.close();
  }
}
