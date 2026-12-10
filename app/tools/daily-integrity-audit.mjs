#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Deterministic daily integrity audit for OpenPlayers Play Money & Organizer economies.
// Checks: table coverage across every game tab, hands/pots/burned-rake math,
// per-tournament prize/bounty/satellite distribution conservation, 30-min rotation health,
// and wallet non-negativity.

import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FULL_CYCLE_FORMAT_KEYS, releasedRotationFormats } from '../server/play-rotation.js';
import { usesFormatPlayWallet } from '../server/play-wallet.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const REQUIRED_PLAY_GAMES = [
  'holdem', 'omaha', 'omaha5', 'omaha6',
  'shortdeck', 'aof', 'rush', 'rushplo', 'spingold',
];

const FULL_CYCLE_SET = new Set(FULL_CYCLE_FORMAT_KEYS);
const SINGLE_RUN_RULESETS = new Set(['play_flip_go', 'play_mystery_battle', 'play_target_satellite', 'play_short_deck_pko']);
const ENTRY_KINDS = new Set(['tourney_buyin', 'satellite_target_redeem', 'ticket_redeem', 'bot_entry_grant']);
const TERMINAL_KINDS = new Set(['tourney_win', 'tourney_deal']);
const PRIZE_KINDS = new Set(['tourney_win', 'tourney_payout', 'tourney_deal']);
const BOUNTY_KINDS = new Set(['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty']);
const PAYOUT_NONNEG_KINDS = new Set([...PRIZE_KINDS, ...BOUNTY_KINDS, 'satellite_win', 'satellite_seat_value']);

export function defaultAuditDbPath() {
  if (process.env.GGPOKER_DB) return process.env.GGPOKER_DB;
  const dataDir = process.env.GGPOKER_DATA || path.resolve(__dirname, '../server/data');
  return path.join(dataDir, 'ggpoker.db');
}

function tableColumns(db, name) {
  return new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name));
}

function selectCurrentRunTransactions(t, rows) {
  const id = String(t.id || '');
  if (id.startsWith('play-rotation-') || SINGLE_RUN_RULESETS.has(String(t.ruleset || ''))) {
    return rows;
  }
  const terminalKinds = String(t.mode || '').toUpperCase() === 'SATELLITE'
    ? new Set(['tourney_win', 'tourney_deal', 'satellite_win'])
    : TERMINAL_KINDS;
  let runStart = 0;
  let sawTerminal = false;
  for (let i = 0; i < rows.length; i += 1) {
    const kind = rows[i].kind;
    if (ENTRY_KINDS.has(kind)) {
      if (sawTerminal) {
        runStart = i;
        sawTerminal = false;
      }
    } else if (terminalKinds.has(kind)) {
      sawTerminal = true;
    }
  }
  return rows.slice(runStart);
}

function auditSingleTournamentPrizes(db, t, { hasSatReceipts, hasTxReference }) {
  const selectCols = hasTxReference ? 'user_id, kind, amount, currency, reference' : 'user_id, kind, amount, currency';
  const allRows = db.prepare(`SELECT ${selectCols} FROM transactions WHERE tournament_id=? ORDER BY id`).all(t.id);
  const rows = selectCurrentRunTransactions(t, allRows);
  const anomalies = [];
  if (!rows.length) {
    if (Number(t.entrants || 0) >= 2 && Number(t.buyin || 0) > 0) {
      anomalies.push({ code: 'tournament_missing_ledger', severity: 'error', detail: `Completed tournament ${t.id} ("${t.name}") has ${t.entrants} entrants but no transactions.` });
    }
    return { anomalies, prizes: 0, bounties: 0, ticketsAwarded: 0, netBuyins: 0 };
  }

  const formatWallet = !!usesFormatPlayWallet(t);
  let buyins = 0;
  let buyinCount = 0;
  let refunds = 0;
  let refundCount = 0;
  let rebuyGross = 0;
  let addonGross = 0;
  let addonCount = 0;
  let ticketEntries = 0;
  let prizes = 0;
  let bounties = 0;
  let ticketsAwarded = 0;
  const satWinRefs = [];
  let hasWinOrDeal = false;

  for (const r of rows) {
    const amt = Number(r.amount || 0);
    if (formatWallet && amt !== 0 && r.currency !== 'PLAY' && r.currency !== 'TICKET') {
      anomalies.push({ code: 'tournament_wrong_currency', severity: 'error', detail: `Tournament ${t.id} wrote non-PLAY currency ${r.currency} on ${r.kind} (${amt}).` });
    }
    if (PAYOUT_NONNEG_KINDS.has(r.kind) && amt < 0) {
      anomalies.push({ code: 'tournament_negative_payout', severity: 'error', detail: `Tournament ${t.id} wrote negative ${r.kind} (${amt}).` });
    }
    if (r.kind === 'tourney_buyin') {
      buyins += -amt;
      if (amt < 0) buyinCount += 1;
    } else if (r.kind === 'tourney_refund') {
      refunds += amt;
      if (amt > 0) refundCount += 1;
    } else if (r.kind === 'tourney_rebuy') {
      rebuyGross += -amt;
    } else if (r.kind === 'tourney_addon') {
      addonGross += -amt;
      addonCount += 1;
    } else if (r.kind === 'satellite_target_redeem' || r.kind === 'ticket_redeem') {
      ticketEntries += 1;
    } else if (PRIZE_KINDS.has(r.kind)) {
      prizes += amt;
      if (r.kind === 'tourney_win' || r.kind === 'tourney_deal') hasWinOrDeal = true;
    } else if (BOUNTY_KINDS.has(r.kind)) {
      bounties += amt;
    } else if (r.kind === 'satellite_win' && r.currency === 'TICKET') {
      ticketsAwarded += amt;
      if (r.reference) satWinRefs.push(String(r.reference));
    }
  }

  const buyin = Math.max(0, Number(t.buyin || 0));
  const fee = Math.max(0, Number(t.fee || 0));
  const gtd = Math.max(0, Number(t.gtd || 0));
  const unitCost = buyin + fee;
  const netBuyins = buyins - refunds;
  const paidUnits = unitCost > 0 ? Math.round(netBuyins / unitCost) : Math.max(0, buyinCount - refundCount);
  const netBuyinWithoutFee = Math.max(0, netBuyins - paidUnits * fee);
  const addonFee = Math.max(0, Number(t.addon_fee || 0));
  const reloads = rebuyGross + Math.max(0, addonGross - addonCount * addonFee);
  const mode = String(t.mode || 'STANDARD').toUpperCase();

  // Fully refunded cancelled-after-start or zero-net-entry tournaments owe zero prizes.
  if (paidUnits === 0 && ticketEntries === 0 && gtd === 0) {
    if (prizes !== 0 || bounties !== 0) {
      anomalies.push({ code: 'tournament_prize_mismatch', severity: 'error', detail: `Tournament ${t.id} refunded all buy-ins but distributed prizes=${prizes} bounties=${bounties}.` });
    }
    return { anomalies, prizes, bounties, ticketsAwarded, netBuyins };
  }

  if (t.ruleset === 'play_mystery_battle') {
    if (prizes !== 900 || bounties !== 756) {
      anomalies.push({ code: 'tournament_prize_mismatch', severity: 'error', detail: `Mystery Battle ${t.id} expected prizes=900, bounties=756; got prizes=${prizes}, bounties=${bounties}.` });
    }
    return { anomalies, prizes, bounties, ticketsAwarded, netBuyins };
  }

  if (mode === 'SATELLITE') {
    const totalEntrants = paidUnits + ticketEntries;
    if (totalEntrants >= 2 && ticketsAwarded < 1) {
      anomalies.push({ code: 'tournament_satellite_no_tickets', severity: 'error', detail: `Satellite ${t.id} finished with ${totalEntrants} entrants but awarded 0 tickets.` });
    }
    if (t.ruleset !== 'play_target_satellite' && t.payout_curve === 'gg' && Number(t.target_buyin || 0) > 0) {
      const targetBuyin = Math.floor(Number(t.target_buyin));
      const pool = Math.max(gtd, netBuyinWithoutFee + reloads + ticketEntries * buyin);
      const expectedSeats = pool >= targetBuyin ? Math.floor(pool / targetBuyin) : 1;
      const expectedRemainder = pool >= targetBuyin ? Math.max(0, pool - expectedSeats * targetBuyin) : 0;
      if (ticketsAwarded !== expectedSeats || prizes !== expectedRemainder) {
        anomalies.push({
          code: 'tournament_prize_mismatch',
          severity: 'error',
          detail: `Satellite ${t.id} expected ${expectedSeats} seat ticket(s) + ${expectedRemainder} remainder; got ${ticketsAwarded} ticket(s) + ${prizes} cash.`,
        });
      }
    }
    if (t.target_tournament_id && hasSatReceipts && ticketsAwarded > 0) {
      const delivered = satWinRefs.length
        ? Number(db.prepare(`SELECT COUNT(*) n FROM satellite_target_receipts
            WHERE source_tournament_id=? AND ticket_reference IN (${satWinRefs.map(() => '?').join(',')})
              AND status IN ('registered','converted','paid_out')`).get(t.id, ...satWinRefs)?.n || 0)
        : Number(db.prepare(`SELECT COUNT(*) n FROM satellite_target_receipts
            WHERE source_tournament_id=? AND status IN ('registered','converted','paid_out')`).get(t.id)?.n || 0);
      if (delivered < ticketsAwarded) {
        anomalies.push({
          code: 'satellite_seat_undelivered',
          severity: 'error',
          detail: `Satellite ${t.id} awarded ${ticketsAwarded} ticket(s) for ${t.target_tournament_id} but only ${delivered} receipt(s) delivered/converted.`,
        });
      }
    }
    return { anomalies, prizes, bounties, ticketsAwarded, netBuyins };
  }

  if (mode === 'BOUNTY' || mode === 'MYSTERY') {
    const explicitBounty = Math.max(0, Math.floor(Number(t.bounty || 0)));
    const bountyShare = explicitBounty > 0 && explicitBounty < buyin ? explicitBounty : Math.floor(buyin / 2);
    const prizeShare = Math.max(0, buyin - bountyShare);
    const totalEntries = paidUnits + ticketEntries;
    const expectedMain = Math.max(gtd, Math.max(0, netBuyinWithoutFee - paidUnits * bountyShare) + ticketEntries * prizeShare + reloads);
    const expectedBounty = totalEntries * bountyShare;

    if (t.bounty_variant === 'ocean_ko') {
      if (prizes !== expectedMain) {
        anomalies.push({ code: 'tournament_prize_mismatch', severity: 'error', detail: `Ocean KO ${t.id} prizes=${prizes} != expectedMain=${expectedMain}.` });
      }
      if (expectedBounty > 0 && bounties <= 0) {
        anomalies.push({ code: 'tournament_bounty_mismatch', severity: 'error', detail: `Ocean KO ${t.id} distributed 0 bounties.` });
      }
    } else if (Number(t.time_limit_min || 0) > 0) {
      // Survival cutoff rolls eliminated players' bounties into the remaining main prize pool.
      if (prizes + bounties !== expectedMain + expectedBounty || prizes < expectedMain) {
        anomalies.push({
          code: 'tournament_prize_mismatch',
          severity: 'error',
          detail: `Survival Bounty ${t.id} prizes(${prizes})+bounties(${bounties}) != expected(${expectedMain + expectedBounty}).`,
        });
      }
    } else {
      if (prizes !== expectedMain) {
        anomalies.push({ code: 'tournament_prize_mismatch', severity: 'error', detail: `Bounty tournament ${t.id} prizes=${prizes} != expectedMain=${expectedMain}.` });
      }
      if (bounties !== expectedBounty) {
        anomalies.push({ code: 'tournament_bounty_mismatch', severity: 'error', detail: `Bounty tournament ${t.id} bounties=${bounties} != expectedBounty=${expectedBounty}.` });
      }
    }
    if (expectedMain > 0 && !hasWinOrDeal) {
      anomalies.push({ code: 'tournament_missing_winner_credit', severity: 'error', detail: `Tournament ${t.id} completed without a tourney_win or deal receipt.` });
    }
    return { anomalies, prizes, bounties, ticketsAwarded, netBuyins };
  }

  // STANDARD (Freezeout, Re-Entry, Rebuy+Add-On, Deepstack, N-Stack, PLO-5, Flip & Go)
  if (t.phase_type !== 'day1') {
    const expectedMain = Math.max(gtd, netBuyinWithoutFee + reloads + ticketEntries * buyin);
    if (prizes !== expectedMain) {
      anomalies.push({ code: 'tournament_prize_mismatch', severity: 'error', detail: `Tournament ${t.id} ("${t.name}") prizes=${prizes} != expectedPool=${expectedMain}.` });
    }
    if (expectedMain > 0 && !hasWinOrDeal) {
      anomalies.push({ code: 'tournament_missing_winner_credit', severity: 'error', detail: `Tournament ${t.id} completed without a tourney_win or deal receipt.` });
    }
  }
  return { anomalies, prizes, bounties, ticketsAwarded, netBuyins };
}

export function runDailyIntegrityAudit(db, { nowMs = Date.now(), windowHours = 24, expectedRotationFormats = null } = {}) {
  const anomalies = [];
  const nowIso = new Date(nowMs).toISOString();
  const sinceIso = new Date(nowMs - windowHours * 3600_000).toISOString();
  const staleRunningIso = new Date(nowMs - 12 * 3600_000).toISOString();
  const overdueStartIso = new Date(nowMs - 15 * 60_000).toISOString();
  const within12hIso = new Date(nowMs + 12 * 3600_000).toISOString();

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

  // 2. Hands, pots, winners & burned rake math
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

  // 3. Tournament lifecycle, prize conservation, and 30-min rotation health
  const tournamentsStats = { registering: 0, running: 0, completed24h: 0, stuckRunning: 0, overdueRegistering: 0 };
  const tournamentPrizes = { checked: 0, totalBuyins: 0, totalPrizes: 0, totalBounties: 0, totalTickets: 0, mismatches: 0 };
  const rotation = {
    started24h: 0, completed24h: 0, activeCovers: 0,
    adjacentDuplicates: 0, closedLateRegUpcoming: 0, unboundSatellites: 0,
    byFormat: {}, missingFormats: [],
  };

  if (hasTable('tournaments')) {
    const tCols = tableColumns(db, 'tournaments');
    const counts = db.prepare('SELECT status, COUNT(*) n FROM tournaments WHERE COALESCE(enabled,1)=1 GROUP BY status').all();
    for (const c of counts) {
      if (c.status === 'registering') tournamentsStats.registering = Number(c.n);
      if (c.status === 'running') tournamentsStats.running = Number(c.n);
    }
    const completed = db.prepare("SELECT COUNT(*) n FROM tournaments WHERE status='completed' AND julianday(start_at) >= julianday(?)").get(sinceIso);
    tournamentsStats.completed24h = Number(completed?.n || 0);

    // Zero-buyin showcase-* rows remain running as hidden historical state by contract;
    // flag any non-showcase or paid tournament stuck running past 12h.
    const buyinFilter = tCols.has('buyin') ? "AND NOT (id LIKE 'showcase-%' AND COALESCE(buyin,0)=0)" : "AND id NOT LIKE 'showcase-%'";
    const stuck = db.prepare(`SELECT id, name, start_at FROM tournaments WHERE status='running' AND COALESCE(enabled,1)=1 ${buyinFilter} AND julianday(start_at) < julianday(?)`).all(staleRunningIso);
    tournamentsStats.stuckRunning = stuck.length;
    for (const s of stuck) {
      anomalies.push({ code: 'stuck_running_tournament', severity: 'warn', detail: `Tournament ${s.id} ("${s.name}") running since ${s.start_at}.` });
    }

    const overdue = db.prepare("SELECT id, name, start_at, entrants FROM tournaments WHERE status='registering' AND COALESCE(enabled,1)=1 AND entrants >= 2 AND julianday(start_at) < julianday(?)").all(overdueStartIso);
    tournamentsStats.overdueRegistering = overdue.length;
    for (const o of overdue) {
      anomalies.push({ code: 'overdue_registering_tournament', severity: 'error', detail: `Tournament ${o.id} ("${o.name}") has ${o.entrants} entrants but did not start after ${o.start_at}.` });
    }

    // 3b. Per-tournament Play Money prize / bounty / satellite conservation
    if (hasTable('transactions') && tCols.has('buyin') && tCols.has('play_money')) {
      const hasSatReceipts = hasTable('satellite_target_receipts');
      const hasTxReference = tableColumns(db, 'transactions').has('reference');
      const paidEvents = db.prepare(`SELECT * FROM tournaments
        WHERE status='completed' AND COALESCE(play_money,0)=1 AND COALESCE(chip_economy,0)=0
          AND COALESCE(buyin,0)>0 AND julianday(start_at) >= julianday(?)
        ORDER BY start_at`).all(sinceIso);
      tournamentPrizes.checked = paidEvents.length;
      for (const ev of paidEvents) {
        const res = auditSingleTournamentPrizes(db, ev, { hasSatReceipts, hasTxReference });
        tournamentPrizes.totalBuyins += res.netBuyins;
        tournamentPrizes.totalPrizes += res.prizes;
        tournamentPrizes.totalBounties += res.bounties;
        tournamentPrizes.totalTickets += res.ticketsAwarded;
        if (res.anomalies.length) {
          tournamentPrizes.mismatches += 1;
          anomalies.push(...res.anomalies);
        }
      }
    }

    // 3c. 30-min rotation schedule, late registration, bound satellites, and zombie covers
    if (hasTable('play_rotation_slots')) {
      rotation.activeCovers = Number(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND status='running' AND COALESCE(enabled,1)=1").get()?.n || 0);
      if (rotation.activeCovers > 2) {
        anomalies.push({ code: 'zombie_rotation_covers', severity: 'error', detail: `${rotation.activeCovers} play-rotation-cover-* events running simultaneously.` });
      }

      const recentSlots = db.prepare(`SELECT s.format, t.status FROM play_rotation_slots s
        JOIN tournaments t ON t.id=s.id
        WHERE COALESCE(t.enabled,1)=1 AND t.status IN ('running','completed') AND julianday(t.start_at) >= julianday(?)`).all(sinceIso);
      for (const r of recentSlots) {
        rotation.started24h += 1;
        if (r.status === 'completed') rotation.completed24h += 1;
        rotation.byFormat[r.format] = (rotation.byFormat[r.format] || 0) + 1;
      }

      const canonical = db.prepare(`SELECT s.id, s.format, t.start_at FROM play_rotation_slots s
        JOIN tournaments t ON t.id=s.id
        WHERE s.id NOT LIKE 'play-rotation-cover-%' AND COALESCE(t.enabled,1)=1
          AND julianday(t.start_at) >= julianday(?)
        ORDER BY t.start_at`).all(sinceIso);
      const distinctFormats = new Set(canonical.map((r) => r.format));
      if (distinctFormats.size > 1) {
        let prevSlot = null;
        let prevFmt = null;
        for (const r of canonical) {
          const m = /^play-rotation-(\d+)$/.exec(r.id);
          if (!m) continue;
          const slotNum = Number(m[1]);
          if (prevSlot !== null && slotNum === prevSlot + 1 && prevFmt === r.format) {
            rotation.adjacentDuplicates += 1;
            anomalies.push({ code: 'rotation_adjacent_duplicate', severity: 'error', detail: `Adjacent rotation slots ${prevSlot} & ${slotNum} share format "${r.format}".` });
          }
          prevSlot = slotNum;
          prevFmt = r.format;
        }
      }

      if (tCols.has('late_reg') && tCols.has('max_players')) {
        const upcoming = db.prepare(`SELECT s.id, s.format, t.late_reg, t.max_players, t.ruleset, t.mode
          FROM play_rotation_slots s JOIN tournaments t ON t.id=s.id
          WHERE s.id NOT LIKE 'play-rotation-cover-%' AND t.status='registering' AND COALESCE(t.enabled,1)=1
            AND julianday(t.start_at) > julianday(?)`).all(nowIso);
        for (const u of upcoming) {
          if (FULL_CYCLE_SET.has(u.format) && u.format !== 'flip' && Number(u.late_reg || 0) <= 0) {
            rotation.closedLateRegUpcoming += 1;
            anomalies.push({ code: 'rotation_late_reg_closed', severity: 'error', detail: `Upcoming slot ${u.id} (${u.format}) has late_reg=${u.late_reg}.` });
          }
        }
      }

      if (tCols.has('target_tournament_id') && tCols.has('mode')) {
        const unboundSats = db.prepare(`SELECT s.id, s.format, t.start_at FROM play_rotation_slots s
          JOIN tournaments t ON t.id=s.id
          WHERE s.id NOT LIKE 'play-rotation-cover-%' AND t.mode='SATELLITE'
            AND s.format IN ('sat_masters','sat_deepstack')
            AND t.status IN ('registering','running') AND COALESCE(t.enabled,1)=1
            AND julianday(t.start_at) <= julianday(?)
            AND COALESCE(t.target_tournament_id,'')=''`).all(within12hIso);
        rotation.unboundSatellites = unboundSats.length;
        for (const u of unboundSats) {
          anomalies.push({ code: 'rotation_satellite_unbound', severity: 'error', detail: `Upcoming satellite ${u.id} (${u.format}) has no bound target_tournament_id.` });
        }
      }

      if (expectedRotationFormats) {
        const expected = releasedRotationFormats(expectedRotationFormats).map((f) => f.key);
        rotation.missingFormats = expected.filter((k) => !rotation.byFormat[k]);
        for (const k of rotation.missingFormats) {
          anomalies.push({ code: 'missing_rotation_format', severity: 'error', detail: `Expected rotation format "${k}" did not run in the last ${windowHours}h.` });
        }
      }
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
    tournamentPrizes,
    rotation,
    wallets: walletStats,
    anomalies,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const expectArg = args.find((a) => a.startsWith('--expect-formats='));
  const expectedRotationFormats = expectArg ? expectArg.slice('--expect-formats='.length) : null;
  const dbPathArg = args.find((a) => !a.startsWith('--'));
  const dbPath = dbPathArg || defaultAuditDbPath();
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    const report = runDailyIntegrityAudit(db, { expectedRotationFormats });
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[OpenPlayers Daily Integrity Audit] ${report.ok ? 'PASS' : 'FAIL'} (${report.checkedAt})`);
      console.log(`  Hands (24h): ${report.hands.checked} checked · pot=${report.hands.totalPot} · rakeBurned=${report.hands.totalRakeBurned} · badMath=${report.hands.badMath}`);
      console.log(`  Tournaments: registering=${report.tournaments.registering} · running=${report.tournaments.running} · completed24h=${report.tournaments.completed24h} · stuck=${report.tournaments.stuckRunning}`);
      console.log(`  Prizes (${report.windowHours}h): ${report.tournamentPrizes.checked} checked · buyins=${report.tournamentPrizes.totalBuyins} · prizes=${report.tournamentPrizes.totalPrizes} · bounties=${report.tournamentPrizes.totalBounties} · tickets=${report.tournamentPrizes.totalTickets} · mismatches=${report.tournamentPrizes.mismatches}`);
      console.log(`  Rotation: started=${report.rotation.started24h} · completed=${report.rotation.completed24h} · activeCovers=${report.rotation.activeCovers} · distinctFormats=${Object.keys(report.rotation.byFormat).length}`);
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
