// Live multi-table tournament room.
//
// `tournament.js` is the pure seating engine: it decides who belongs at which
// table. A room is the live counterpart: it owns the flights of one tournament,
// moves real players between live tables, assigns finish places across the
// whole field and calls back into the server for persistence and sockets.
//
// Every table operation goes through `ops`, so the room is testable with fake
// tables (see tournament-room.test.js) and the server keeps all database and
// transport code in index.js. Stacks live on the tables, never in the room.

import { randomInt } from 'node:crypto';
import {
  harmonicSplit, icmSplit,
  balanceAll,
  flightTableId,
  nextFlightIndex,
  spreadFlightIndex,
  tableToConsolidate,
  tablesToBreak,
  MIN_TABLE_SIZE,
  payoutFor,
  payoutTable,
  ticketFor,
} from './tournament.js';
import { flipGoPrizes, skippedFlipPrizes } from './flip-go-prizes.js';
import { mysteryBattlePayouts } from './mystery-battle-runtime.js';
import {
  FFT_SEAT_PICK_SECONDS,
  buildMysteryEnvelopePool,
  computeFftBlindAdjustment,
  computeFftChessClockMs,
  evaluateTimeLimitSurvival,
  fftSeatSelectionOrder,
  ggBlindLevels,
  ggPaidPlaces,
  ggPayoutTable,
  addToTopPlaces,
  nextBreakWindow,
  shouldCloseLateRegAtItm,
} from './gg-tournament-rules.js';
import { DEAL_VOTE_MS, createMttDeal, expireMttDeal, mttDealAward, mttDealSnapshot, respondMttDeal, settlePendingMttDeal, toggleMttDealOptIn, voidMttDealOnFieldChange } from './mtt-deal.js';
import { breakState, resumeLevelStart, syncBlindClock } from './tournament-clock.js';
import { TB_CARD_SECONDS } from './timeBankCards.js';
import { MAX_FLIGHTS } from './tournament-capacity.js';

/** The public Go final always plays nine-handed. */
const GO_FINAL_SEATS = 9;

export class TournamentRoom {
  /**
   * @param {object} options
   * @param {string} options.id                tournament id
   * @param {number} options.seats             seats per flight
   * @param {object} options.tournament        shared descriptor handed to every flight table
   * @param {number} [options.maxTables]       flight cap for this event
   * @param {object} options.ops               server operations (see index.js)
   */
  constructor({ id, seats, tournament, maxTables = MAX_FLIGHTS, ops }) {
    if (!id) throw new Error('id is required');
    if (!Number.isInteger(seats) || seats < 2) throw new Error('seats must be at least 2');
    if (!ops) throw new Error('ops are required');
    this.id = id;
    this.seats = seats;
    this.defaultMaxTables = maxTables;
    this.tournament = tournament || {};
    this.finalTableSeats = Number.isInteger(this.tournament.finalTableSeats)
      && this.tournament.finalTableSeats > seats ? this.tournament.finalTableSeats : null;
    this.finalTable = false;
    this.ops = ops;
    this.retiredFlights = new Set();
    this.tournament.managed = true;
    this.flights = []; // [{ index, id }] ascending by index
    this.finished = []; // busted players, newest last: { id, nick, place, payout }
    this.winner = null;
    this.handForHand = false;
    this.dealHeldTables = false;
    this.placesFinalNotified = false;
    this.h4hDealt = new Set();
    this.mttDeal = createMttDeal(this.tournament);
    this.reservesDeployed = false;
    if (this.tournament.mode === 'SHOOTOUT' && !this.tournament.shootoutRound) {
      this.tournament.shootoutRound = 1;
    }
    this.deal = null;
    this.dealCooldownUntil = 0;
    this.flipRound = 1;
    this.flipRoster = [];
    this.flipBank = [];
    this.goPlaces = 0;
    this.roundDue = null; // null outside the bubble; otherwise flights still owed a deal
    this.adminPaused = false;
    this.adminPausedAt = null;
    this.adminPauseReason = '';
  }

  /* ------------------------------ inventory ------------------------------ */

  get maxTables() {
    const field = this.tournament.goQualifiers;
    return this.tournament.flipGoFinal && Number.isSafeInteger(field)
      ? Math.max(this.defaultMaxTables, Math.ceil(field / this.seats))
      : this.defaultMaxTables;
  }

  flightIndexOf(tableId) {
    return this.flights.find((f) => f.id === tableId)?.index ?? null;
  }

  redirectFromRetiredFlight(tableId, playerId) {
    if (!this.retiredFlights.has(tableId)) return null;
    const table = this.tableOf(playerId);
    if (!table) return null;
    return {
      type: 'table_move', from: tableId, tableId: table.cfg.id, reason: 'redirect',
      index: this.flightIndexOf(table.cfg.id), stack: table.seatOf(playerId).player.stack,
    };
  }

  tableOf(playerId) {
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (table?.seatOf(playerId)) return table;
    }
    return null;
  }

  /**
   * A serializable room snapshot for restart recovery (stacks at the last save).
   * `voidLiveHands` (shutdown) returns players in an unfinished hand to their stack at
   * its start: the hand is voided, the usual rule when a server stops mid-hand.
   */
  snapshot({ voidLiveHands = false } = {}) {
    return {
      version: 1,
      ...(this.retiredFlights.size ? { retiredFlights: [...this.retiredFlights] } : {}),
      ...(this.tournament.goBreak ? {goBreak:{...this.tournament.goBreak}} : {}),
      ...(this.tournament.goFieldSize ? {goFieldSize:this.tournament.goFieldSize,goFinalTable:!!this.goFinalTable} : {}),
      deal: structuredClone(this.deal), dealCooldownUntil: this.dealCooldownUntil,
      flipRound: this.flipRound, flipStages: this.tournament.flipStages,
      ...(this.tournament.flipGoLevels ? {flipGoLevels:true} : {}),
      ...(this.tournament.goAwards ? {goAwards:[...this.tournament.goAwards]} : {}),
      flipRoster: structuredClone(this.flipRoster), flipBank: structuredClone(this.flipBank), goPlaces: this.goPlaces,
      // A shutdown voids a live hand: only its flight must replay this round.
      roundDue: this.roundDue && [...new Set([...this.roundDue, ...this.flights
        .filter(f => this.ops.table(f.id)?.handInProgress()).map(f => f.id)])],
      savedAt: Date.now(),
      ...(this.adminPaused ? { adminPause: { at: this.adminPausedAt, reason: this.adminPauseReason } } : {}),
      level: Number(this.tournament.level) || 1,
      levelStartedAt: Number(this.tournament.levelStartedAt) || null,
      ...(this.tournament.levelEveryHands ? { levelEveryHands: this.tournament.levelEveryHands, levelHandBase: this.tournament.levelHandBase || 0, levelBase: this.tournament.levelBase || Number(this.tournament.level) || 1 } : {}),
      entrants: this.tournament.entrants ?? null,
      ...(this.tournament.prizePool != null ? { prizePool: Number(this.tournament.prizePool) || 0 } : {}),
      ...(this.reservesDeployed ? { reservesDeployed: true } : {}),
      ...(this.tournament.mysteryItmUnlocked ? { mysteryItmUnlocked: true } : {}),
      ...(this.tournament.mysteryPool
        ? {
          mysteryPool: {
            envelopes: [...(this.tournament.mysteryPool.envelopes || [])],
            drawn: [...(this.tournament.mysteryPool.drawn || [])],
          },
        }
        : {}),
      ...(Number.isSafeInteger(this.tournament.goPrizeTableRevision) ? {goPrizeTableRevision:this.tournament.goPrizeTableRevision} : {}),
      ...(this.tournament.goQualifiers ? {goAwards:this.tournament.goAwards,flipGoLevels:this.tournament.flipGoLevels,goQualifiers:this.tournament.goQualifiers,flipGoFinal:this.tournament.flipGoFinal,baseSb:this.tournament.baseSb,baseBb:this.tournament.baseBb} : {}),
      addonBreakUntil: this.tournament.addonBreakUntil || null,
      // Once the add-on break has closed it stays closed: a restart must not offer it again.
      ...(this.tournament.addonBreakClosed ? { addonBreakClosed: true } : {}),
      ...(this.tournament.addonOffered ? { addonOffered: true } : {}),
      ...(this.tournament.fft ? { fft: structuredClone(this.tournament.fft) } : {}),
      ...(this.tournament.unclaimedBounty > 0 ? { unclaimedBounty: this.tournament.unclaimedBounty } : {}),
      ...(Number.isSafeInteger(this.tournament.oceanKoReserve) && this.tournament.oceanKoReserve !== 0 ? { oceanKoReserve: this.tournament.oceanKoReserve } : {}),
      ...(this.tournament.survivalRollover?.amount > 0 ? { survivalRollover: { ...this.tournament.survivalRollover } } : {}),
      ticketValue: this.tournament.ticketValue ?? null,
      winner: this.winner,
      finalTable: this.finalTable,
      shootoutTable:this.shootoutTable||null,
      ...(this.mttDeal?.completed || this.mttDeal?.phase === 'proposing' || this.mttDeal?.phase === 'pending' || this.mttDeal?.optIns?.length
        ? {
          mttDeal: {
            allowed: !!this.mttDeal.allowed,
            optIns: [...(this.mttDeal.optIns || [])],
            phase: this.mttDeal.phase,
            splits: this.mttDeal.splits ? this.mttDeal.splits.map((s) => ({ ...s })) : null,
            accepts: [...(this.mttDeal.accepts || [])],
            voteEndsAt: this.mttDeal.voteEndsAt || null,
            completed: this.mttDeal.completed
              ? {
                awards: this.mttDeal.completed.awards.map((a) => ({ ...a })),
                acceptedAt: this.mttDeal.completed.acceptedAt,
              }
              : null,
          },
        }
        : {}),
      finished: this.finished.map((record) => ({ ...record })),
      flights: this.flightState().map((flight) => {
        const table = this.ops.table(flight.id);
        const knockouts = table?.pendingKnockouts?.() || [];
        const voiding = voidLiveHands && table?.handInProgress();
        return {
        index: flight.index,
        id: flight.id,
        // Dealing increments handNo. An interrupted deal has no saved result.
        handNo: Math.max(0, (Number(table?.handNo) || 0) - (voiding ? 1 : 0)),
        button: voiding ? table.handStartButton : table?.button,
        handStartStack: table?.handStartStack,
        players: flight.players.map((p) => ({
          id: p.id, nick: p.nick, avatar: p.avatar, bounty: p.bounty, stack: voidLiveHands && p.startStack != null ? p.startStack : p.stack,
          seat: p.seat, away: p.away, sittingOut: p.sittingOut, isBot: p.isBot, scheduleBot: !!p.scheduleBot,
          reserveStacks: Number.isInteger(p.reserveStacks) ? p.reserveStacks : 0,
          pendingChips: Number.isInteger(p.pendingChips) ? p.pendingChips : 0,
          rebuysUsed: Number.isInteger(p.rebuysUsed) ? p.rebuysUsed : 0,
          ...(!p.stack && p.rebuyPrompted ? { rebuyPrompted: true } : {}),
          ...(Number(p.rebuyOfferUntil) > 0 ? { rebuyOfferUntil: Number(p.rebuyOfferUntil) } : {}),
          ...(p.rebuyDeclined ? { rebuyDeclined: true } : {}),
          addonTaken: !!p.addonTaken,
          ...(Number.isFinite(p.chessClockMs) ? { chessClockMs: p.chessClockMs } : {}),
          // Knockout awards held until the money is reached: lost on a restart if not saved.
          ...(p.pendingBounty > 0 ? { pendingBounty: p.pendingBounty } : {}),
        })),
        // Knockouts still waiting for the post-hand tick, with who won each: the pots that decide
        // them are not saved, and without this the bounty went to the champion after a restart.
        ...(knockouts.length ? { knockouts } : {}),
        };
      }),
    };
  }

  /**
   * Rebuild a room from a snapshot taken after a hand. The interrupted hand is
   * not replayed: players return with the recorded stacks and the blind clock
   * resumes where it was: it is paused while the server is down, so the time
   * since the snapshot was saved never counts towards a level. Missing/older
   * snapshots are ignored.
   */
  restore(snapshot, now = Date.now()) {
    if (!snapshot || snapshot.version !== 1) return false;
    this.retiredFlights = new Set(snapshot.retiredFlights ?? []);
    if(snapshot.goBreak)this.tournament.goBreak={...snapshot.goBreak};
    if(Number.isSafeInteger(snapshot.goPrizeTableRevision))this.tournament.goPrizeTableRevision=snapshot.goPrizeTableRevision;
    else delete this.tournament.goPrizeTableRevision;
    if(snapshot.goQualifiers)Object.assign(this.tournament,{goQualifiers:snapshot.goQualifiers,flipGoFinal:snapshot.flipGoFinal,goAwards:snapshot.goAwards,legacyGoAwards:!snapshot.goAwards && !snapshot.flipGoLevels});
    if(snapshot.flipGoLevels)Object.assign(this.tournament,{flipGoLevels:true,blindEvery:5});
    if(snapshot.goQualifiers && snapshot.baseBb>0 && snapshot.baseSb>0)Object.assign(this.tournament,{baseBb:snapshot.baseBb,baseSb:snapshot.baseSb});
    this.deal = structuredClone(snapshot.deal ?? null);
    this.dealCooldownUntil = snapshot.dealCooldownUntil ?? 0;
    this.flipRound = snapshot.flipRound || 1;
    this.flipRoster = structuredClone(snapshot.flipRoster || []);
    this.flipBank = structuredClone(snapshot.flipBank || []);
    if(snapshot.goFieldSize)this.tournament.goFieldSize=snapshot.goFieldSize;
    if(snapshot.goFinalTable){this.goFinalTable=true;this.seats=GO_FINAL_SEATS;}
    this.goPlaces = snapshot.goPlaces || 0;
    if(snapshot.flipGoLevels)Object.assign(this.tournament,{flipGoLevels:true,blindEvery:5});
    if(snapshot.goAwards)this.tournament.goAwards=[...snapshot.goAwards];
    if (snapshot.flipStages) this.tournament.flipStages = snapshot.flipStages;
    const level = Math.max(1, Number(snapshot.level) || 1);
    const until = Number(snapshot.addonBreakUntil) || null;
    this.tournament.addonBreakUntil = snapshot.savedAt && until > snapshot.savedAt
      && breakState(this.tournament, snapshot.savedAt).breakEndsAt !== until
      ? until + Math.max(0, now - snapshot.savedAt) : until;
    // The lifecycle sync works out the synchronized break. Seating the restored players below
    // can start a hand before the first sync, so a room restored inside the break sets it here:
    // without it one hand was dealt in the break after a restart.
    const brk = this.tournament.payoutCurve === 'gg' ? nextBreakWindow(this.tournament, now) : null;
    if (brk?.active) this.tournament.activeBreak = brk;
    this.tournament.level = level;
    this.tournament.levelStartedAt = resumedLevelStart(this.tournament, snapshot, now);
    if (snapshot.adminPause) this.restoreAdminPause(snapshot, now);
    if (snapshot.levelEveryHands) {
      this.tournament.levelEveryHands = Number(snapshot.levelEveryHands) || 0;
      this.tournament.levelHandBase = Number(snapshot.levelHandBase) || 0;
      this.tournament.levelBase = Math.max(1, Number(snapshot.levelBase) || level);
    }
    if (snapshot.entrants != null) {
      this.tournament.entrants = Math.max(Number(this.tournament.entrants) || 0, Number(snapshot.entrants) || 0);
    }
    if (snapshot.prizePool != null) {
      this.tournament.prizePool = Math.max(Number(this.tournament.prizePool) || 0, Number(snapshot.prizePool) || 0);
    }
    if (snapshot.reservesDeployed) this.reservesDeployed = true;
    if (snapshot.addonBreakClosed) this.tournament.addonBreakClosed = true;
    if (snapshot.addonOffered) this.tournament.addonOffered = true;
    // Featured final table: seat pick progress, locked seats and the blind adjustment.
    if (snapshot.fft && typeof snapshot.fft === 'object') this.tournament.fft = structuredClone(snapshot.fft);
    if (Number(snapshot.unclaimedBounty) > 0) this.tournament.unclaimedBounty = Number(snapshot.unclaimedBounty);
    // Ocean KO: the bounty pool not yet paid out or carried onto a head, owed to the champion.
    if (Number.isSafeInteger(snapshot.oceanKoReserve)) this.tournament.oceanKoReserve = snapshot.oceanKoReserve;
    if (Number(snapshot.survivalRollover?.amount) > 0) {
      this.tournament.survivalRollover = { amount: Number(snapshot.survivalRollover.amount), places: Number(snapshot.survivalRollover.places) || 1 };
    }
    if (snapshot.mysteryItmUnlocked) this.tournament.mysteryItmUnlocked = true;
    if (snapshot.mysteryPool && typeof snapshot.mysteryPool === 'object') {
      this.tournament.mysteryPool = {
        envelopes: Array.isArray(snapshot.mysteryPool.envelopes) ? [...snapshot.mysteryPool.envelopes] : [],
        drawn: Array.isArray(snapshot.mysteryPool.drawn) ? [...snapshot.mysteryPool.drawn] : [],
      };
    }
    // A satellite keeps the seat value it started with, even if the target event changed since.
    if (snapshot.ticketValue != null) this.tournament.ticketValue = snapshot.ticketValue;
    this.finished = Array.isArray(snapshot.finished) ? snapshot.finished.map((record) => ({ ...record })) : [];
    this.finalTable = snapshot.finalTable === true;
    this.shootoutTable=snapshot.shootoutTable||null;
    this.winner = snapshot.winner || null;
    if (snapshot.mttDeal && typeof snapshot.mttDeal === 'object') {
      this.mttDeal = {
        ...createMttDeal(this.tournament),
        allowed: snapshot.mttDeal.allowed !== false,
        optIns: Array.isArray(snapshot.mttDeal.optIns) ? [...snapshot.mttDeal.optIns] : [],
        phase: snapshot.mttDeal.phase || 'idle',
        splits: Array.isArray(snapshot.mttDeal.splits) ? snapshot.mttDeal.splits.map((s) => ({ ...s })) : null,
        accepts: Array.isArray(snapshot.mttDeal.accepts) ? [...snapshot.mttDeal.accepts] : [],
        completed: snapshot.mttDeal.completed?.awards
          ? {
            awards: snapshot.mttDeal.completed.awards.map((a) => ({ ...a })),
            acceptedAt: snapshot.mttDeal.completed.acceptedAt || null,
          }
          : null,
      };
      this.tournament.dealMade = !!this.mttDeal.completed;
      // A proposal open across a restart keeps its deadline, or gets a fresh one.
      if (Number.isFinite(snapshot.mttDeal.voteEndsAt)) this.mttDeal.voteEndsAt = snapshot.mttDeal.voteEndsAt;
      this.stampDealVote();
    }
    const tables = [];
    for (const flight of Array.isArray(snapshot.flights) ? snapshot.flights : []) {
      const table = this.ensureFlight(Number(flight.index), { finalTable: this.finalTable });
      if (!table) continue;
      if (this.tournament.mysteryBattle && !this.finalTable && flight.id === this.shootoutTable) {
        const capacity = Math.max(0, ...(flight.players || []).map(p => Number.isInteger(p.seat) ? p.seat + 1 : 0));
        if (capacity > table.cfg.seats) {
          table.cfg.seats = capacity;
          while (table.seats.length < capacity) table.seats.push({ index: table.seats.length, player: null });
        }
      }
      table.holdStart = true;
      for (const p of Array.isArray(flight.players) ? flight.players : []) {
        if (table.seatOf(p.id)) continue;
        const stack = Number(p.stack) >= 0 ? Number(p.stack) : 0;
        // Older snapshots omitted the flag. Only generated bot IDs have this form; user IDs are numeric.
        const isBot = p.isBot === true || (p.isBot == null && typeof p.id === 'string' && /^bot-.+-\d+-\d+$/.test(p.id));
        const identity = {
          id: p.id, nick: p.nick, avatar: p.avatar || '', isBot,
          scheduleBot: isBot && !!(p.scheduleBot ?? Number.isSafeInteger(p.id)),
          ...(Number.isInteger(p.reserveStacks) ? { reserveStacks: p.reserveStacks } : {}),
          ...(Number.isInteger(p.pendingChips) ? { pendingChips: p.pendingChips } : {}),
          ...(Number.isInteger(p.rebuysUsed) ? { rebuysUsed: p.rebuysUsed } : {}),
          ...(p.addonTaken != null ? { addonTaken: !!p.addonTaken } : {}),
          ...(Number.isFinite(p.chessClockMs) ? { chessClockMs: p.chessClockMs } : {}),
          ...(Number.isInteger(p.pendingBounty) && p.pendingBounty > 0 ? { pendingBounty: p.pendingBounty } : {}),
        };
        let result = table.sit(identity, Number.isInteger(p.seat) ? p.seat : null, stack);
        if (!result.ok) {
          console.error('tournament restore seat', this.id, table.cfg.id, p.nick, result.error);
          result = table.sit(identity, null, stack);
        }
        const seated = table.seatOf(p.id)?.player;
        if (seated) {
          if (p.bounty != null) seated.bounty = p.bounty;
          if (!stack && p.rebuyOfferUntil > 0) {
            seated.rebuyOfferUntil = p.rebuyOfferUntil;
            seated.rebuyPrompted = !!p.rebuyPrompted && !p.rebuyDeclined;
            if (seated.rebuyPrompted) table.rebuyHoldUntil = Math.max(table.rebuyHoldUntil || 0, p.rebuyOfferUntil);
          }
          if (!stack && p.rebuyDeclined) seated.rebuyDeclined = true;
          if (p.scheduleBot === true && isBot) {
            // Scheduler-owned bots must resume active after restart. Humans and generic
            // bots retain the persisted away/sit-out choice exactly.
            seated.away = false;
            seated.sittingOut = false;
          } else {
            seated.away = !!p.away;
            seated.sittingOut = !!(p.sittingOut || p.away);
          }
        }
      }
      table.finished = this.finished
        .filter((record) => record.tableId === flight.id)
        .map((record) => ({ id: record.id, nick: record.nick, place: record.place, payout: record.payout }));
      table.button = flight.button ?? table.button;
      if (Number.isInteger(flight.handNo) && flight.handNo > 0) table.handNo = flight.handNo;
      table.handStartStack = flight.handStartStack || {};
      table.restoreKnockouts?.(flight.knockouts);
      if (table.occupiedSeats().some(s => s.player.stack === 0)) table.nextHandAt = table.rebuyHoldUntil || 1;
      tables.push(table);
    }
    this.roundDue = Array.isArray(snapshot.roundDue) ? new Set(snapshot.roundDue) : null;
    for (const table of tables) {
      // A restored final table must receive its game/rules transition while
      // held, before the first post-restart hand can be dealt.
      if (this.finalTable) this.ops.onFinalTable?.(table);
      table.holdStart = false;
      if (this.flipping && table.occupiedSeats().some(s => s.player.stack === 0)) table.nextHandAt = now;
      else table.maybeStart?.();
      this.ops.broadcast(table.cfg.id);
      console.log('tournament restore seated', this.id, table.cfg.id, table.occupiedSeats().length);
    }
    if (this.mttDeal?.allowed) {
      this.tournament.dealState = mttDealSnapshot(this.mttDeal, this.alivePlayers());
    }
    return true;
  }

  /** Seats per flight, read from the live tables. */
  flightState() {
    return this.flights.map((flight) => {
      const table = this.ops.table(flight.id);
      const handLive = !!table?.handInProgress();
      const settling = this.owesBountyTick(table);
      return {
        id: flight.id,
        index: flight.index,
        players: table ? table.occupiedSeats().map((seat) => ({
          id: seat.player.id,
          nick: seat.player.nick,
          avatar: seat.player.avatar || '',
          stack: seat.player.stack,
          startStack: handLive && Object.hasOwn(table.handStartStack || {}, seat.player.id) ? table.handStartStack[seat.player.id] : null,
          isBot: !!seat.player.isBot,
          scheduleBot: !!seat.player.scheduleBot,
          inHand: !!seat.player.inHand,
          movable: !settling && isMovable(seat.player, handLive),
          seat: seat.index,
          away: !!seat.player.away,
          sittingOut: !!seat.player.sittingOut,
          bounty: seat.player.bounty,
          reserveStacks: Number.isInteger(seat.player.reserveStacks) ? seat.player.reserveStacks : 0,
          pendingChips: Number.isInteger(seat.player.pendingChips) ? seat.player.pendingChips : 0,
          rebuysUsed: Number.isInteger(seat.player.rebuysUsed) ? seat.player.rebuysUsed : 0,
          ...(seat.player.rebuyPrompted ? { rebuyPrompted: true } : {}),
          ...(Number(seat.player.rebuyOfferUntil) > 0 ? { rebuyOfferUntil: Number(seat.player.rebuyOfferUntil) } : {}),
          ...(seat.player.rebuyDeclined ? { rebuyDeclined: true } : {}),
          addonTaken: !!seat.player.addonTaken,
          ...(Number.isFinite(seat.player.chessClockMs) ? { chessClockMs: seat.player.chessClockMs } : {}),
          ...(seat.player.pendingBounty > 0 ? { pendingBounty: seat.player.pendingBounty } : {}),
        })) : [],
      };
    });
  }

  /**
   * The paid places for this field (OpenPlayers rule, see tournament.js). The field
   * is the registered entrants, or everyone seated or busted so far if more;
   * `minField` covers a bust that is not recorded yet.
   */
  payouts(minField = 0) {
    // A Day 1 flight pays nobody: its players qualify for the Final Phase, where the whole pool
    // is paid. With a ladder here, a finish in a "paid" place carried a prize that a later
    // settlement could credit, up to the full guarantee for the last player out.
    if (this.tournament.phaseType === 'day1') return [];
    if (this.tournament.mysteryBattle) return mysteryBattlePayouts();
    if(this.tournament.flipGoFinal){
      const pool=Number(this.tournament.prizePool)||0, field=Math.max(1,Number(this.tournament.goQualifiers)||2);
      if(this.tournament.goAwards)return this.tournament.goAwards.map((amount,i)=>({place:i+1,amount}));
      return flipGoPrizes(pool,field,this.tournament.legacyGoAwards);
    }
    if (this.deal?.status === 'made') return [{place:1,amount:this.deal.reserve}, ...(this.deal.deferredPlaces || [])];
    if(this.tournament.goQualifiers===9 && this.tournament.flipGoFinal===false){
      if(this.tournament.goAwards)return this.tournament.goAwards.map((amount,i)=>({place:i+1,amount}));
      return skippedFlipPrizes(Number(this.tournament.prizePool)||0);
    }
    if (this.tournament.goAwards) return this.tournament.goAwards.map((amount,i)=>({place:i+1,amount}));
    if (this.flipping) return [];
    if (this.goPlaces) {
      const pool = Math.floor(this.tournament.prizePool);
      if (pool < this.goPlaces) return harmonicSplit(pool, this.goPlaces);
      return harmonicSplit(pool - this.goPlaces, this.goPlaces).map(row => ({...row, amount:row.amount + 1}));
    }
    const seen = this.alivePlayers().length + this.finished.length;
    const field = Math.max(Number(this.tournament.entrants) || 0, seen, minField);
    if (this.tournament.payoutCurve === 'gg' || this.tournament.targetBuyin > 0 || this.tournament.satelliteSeats > 0) {
      const options = {
        mode: this.tournament.mode,
        ticket: this.tournament.ticket,
        targetBuyin: this.tournament.targetBuyin || 0,
        satelliteSeats: this.tournament.satelliteSeats || 0,
      };
      // Survival: bounties rolled in at the cutoff joined the pool after some places were already
      // decided. Those places keep the prize of the pool they were decided in; the places still
      // to be played share what was added. Scaling the whole ladder instead left the difference
      // on the earlier places unpaid.
      const rolled = this.tournament.survivalRollover;
      if (rolled?.amount > 0) {
        // Preserve the original ranks until the rollover has funded them.
        const base = ggPayoutTable(field, Math.max(0, (Number(this.tournament.prizePool) || 0) - rolled.amount),
          { ...options, includeUnpaid: true });
        return addToTopPlaces(base, rolled.amount, rolled.places).filter(row => row.amount > 0 || row.ticket);
      }
      return ggPayoutTable(field, this.tournament.prizePool, options);
    }
    const { mode, ticket, ticketValue } = this.tournament;
    return payoutTable(field, this.tournament.prizePool, { mode, ticket, ticketValue });
  }

  get flipping() { return this.tournament.mode === 'FLIP' && !this.goPlaces; }

  // OpenPlayers rule: the client and web disagree at heads-up. Play to ONE winner
  // per table. An event can bundle successive Flip rounds for its registered
  // field; bank each won stack by account before reseating the next round.
  advanceFlip() {
    if (this.reseating || this.anyHandInProgress() || this.anyHandPending() || this.pendingBusts().length ||
        (!this.anyHandDealt() && !this.flipBank.length && this.flipRoster.length < 2)) return false;
    const alive = this.alivePlayers();
    if (!alive.length || new Set(alive.map(p=>p.tableId)).size !== alive.length) return false;
    const repeat = this.flipRound < (this.tournament.flipStages || 1);
    if (!repeat) {
      const qualified = new Set([...this.flipBank, ...alive].map(p => p.id));
      for (const p of this.flipRoster) if (!p.isBot && !qualified.has(p.id)) this.ops.forfeitFlipLoser?.(p.id);
    }
    for (const p of alive) {
      const bank = this.flipBank.find(b=>b.id === p.id);
      if (bank) bank.stack += p.stack;
      else this.flipBank.push({...p});
    }
    if (repeat) this.flipRound++;
    else this.goPlaces = this.flipBank.length;
    this.reseating = true;
    try {
      for (const f of this.flights) {
        const t = this.ops.table(f.id);
        for (const {player} of t.occupiedSeats()) t.stand(player.id);
        t.flip = repeat;
      }
      const field = repeat ? this.flipRoster : this.flipBank;
      for (const [i,p] of field.entries()) {
        const flightCount = Math.ceil(field.length / this.seats);
        const t = this.ensureFlight(1 + i % flightCount);
        const result = t.sit({...p,isBot:!!(p.isBot || p.scheduleBot)},null,p.stack);
        if (!result.ok) throw new Error(result.error);
        if (!p.isBot) this.ops.notifyPlayer(p.id,{type:'table_move',tableId:t.cfg.id,reason:repeat?'flip':'go'});
      }
      for (const f of [...this.flights]) if (!this.ops.table(f.id).occupiedSeats().length) this.closeFlight(f.id);
      if (!repeat) this.startClock();
    } finally { this.reseating = false; }
    this.ops.checkpoint?.();
    for (const f of this.flights) this.ops.table(f.id).maybeStart();
    return !repeat;
  }

  get dealPaused() { return ['voting','settling'].includes(this.deal?.status); }

  /** A busted human who may still rebuy keeps the field open: no deal can freeze it out. */
  rebuyUndecided() {
    return this.flights.some((f) => {
      const table = this.ops.table(f.id);
      return table?.occupiedSeats().some(({ player: p }) =>
        p && !p.isBot && Number(p.stack) <= 0 && !this.isFinished(p.id) && table.hooks?.mayRebuy?.(table, p));
    });
  }

  /** A rebuy or the add-on can still add money to the prize pool. */
  reloadsStillOpen(now = Date.now()) {
    const t = this.tournament;
    const rebuy = t.rebuyMax != null && t.rebuyMax !== 0 && (Number(t.level) || 1) <= (Number(t.rebuyUntilLevel) || 6);
    const addonOver = !!t.addonBreakClosed || (Number(t.addonBreakUntil) > 0 && now >= Number(t.addonBreakUntil));
    return rebuy || (Number(t.addonChips) > 0 && !addonOver);
  }

  /** A deal proposal is open or awards are agreed: the prize pool may no longer change. */
  dealLocksPool() {
    return !!this.mttDeal && (!!this.mttDeal.completed || this.mttDeal.phase === 'proposing' || this.mttDeal.phase === 'pending');
  }

  /** The final-table deal reached through the tournament controls is open, pending or agreed. */
  mttDealEngaged() {
    const deal = this.mttDeal;
    return !!deal && (!!deal.completed || deal.phase !== 'idle' || (deal.optIns || []).length > 0);
  }

  canOfferDeal(id) {
    // The two deal mechanisms never run on the same final table: each pays the pool by itself.
    // GG-curve events deal only through the tournament controls.
    if (this.tournament.payoutCurve === 'gg' || this.mttDealEngaged()) return false;
    if (this.winner || this.deal || Date.now() < this.dealCooldownUntil || this.flipping || ['SATELLITE','SPIN','BATTLE_ROYALE'].includes(this.tournament.mode)
        || this.anyHandInProgress() || this.pendingBusts().length || this.rebuyUndecided()) return false;
    const players = this.alivePlayers();
    const prizes = this.payouts().slice(0,players.length);
    return players.length >= 2 && players.length <= (this.tournament.dealMaxPlayers ?? 4) &&
      players.length <= 8 && players.every(p => !p.isBot) && players.some(p => p.id === id) &&
      prizes[0]?.amount > (prizes[1]?.amount ?? 0) && prizes.reduce((n,p)=>n+p.amount,0) > 1;
  }

  changeDeal(next, resume = true, save = () => this.ops.checkpoint?.()) {
    const old = this.deal;
    const previousCooldown = this.dealCooldownUntil;
    if (!next && old?.status === 'voting') this.dealCooldownUntil = Date.now() + 60_000;
    this.deal = next;
    try { save(); } catch (err) { this.deal = old; this.dealCooldownUntil = previousCooldown; throw err; }
    for (const f of this.flights) {
      const t = this.ops.table(f.id);
      if (resume && !this.dealPaused) t.maybeStart();
      this.ops.broadcast(f.id);
    }
  }

  requestDeal(id) {
    if (!this.canOfferDeal(id)) return {ok:false,error:'Deal unavailable'};
    const players = this.alivePlayers();
    const schedule = this.payouts();
    const prizes = schedule.slice(0,players.length).map(p=>p.amount);
    const pool = prizes.reduce((n,p)=>n+p,0);
    const reserve = Math.min(prizes[0] - (prizes[1] ?? 0),pool-1,Math.max(1,Math.round(pool*(this.tournament.dealReservePercent ?? 5)/100)));
    prizes[0] -= reserve;
    const amounts = icmSplit(players.map(p => p.stack), prizes);
    this.changeDeal({id:crypto.randomUUID(),status:'voting',reserve,
      deferredPlaces: (this.tournament.reentry_max || this.tournament.rebuy_max || this.tournament.addon_chips)
        ? schedule.slice(players.length) : [],
      endsAt:Date.now()+(this.tournament.dealTimeoutMs ?? 30000),
      shares:players.map((p,i)=>({id:p.id,amount:amounts[i]})), accepted:[]});
    return {ok:true};
  }

  sameDealField() {
    const field = this.alivePlayers();
    return field.length === this.deal.shares.length && field.every(p=>!p.isBot && this.deal.shares.some(s=>s.id===p.id));
  }

  voteDeal(playerId,id,accept) {
    const d = this.deal;
    if (d?.status !== 'voting' || d.id !== id || !d.shares.some(s=>s.id===playerId) || typeof accept !== 'boolean')
      return {ok:false,error:'No active vote'};
    if (Date.now() >= d.endsAt || !this.sameDealField()) { this.changeDeal(null); return {ok:false,error:'Vote expired'}; }
    if (!accept) { this.changeDeal(null); return {ok:true}; }
    const accepted = [...new Set([...d.accepted,playerId])];
    this.changeDeal({...d,accepted,status:accepted.length===d.shares.length?'settling':'voting'});
    if (this.deal.status === 'settling') this.settleDeal();
    return {ok:true};
  }

  settleDeal() {
    const deal = this.deal;
    const save = () => {
      for (const share of deal.shares) if (share.amount)
        this.ops.creditDeal({...share,reference:`deal:${this.id}:${deal.id}:${share.id}`});
      this.ops.checkpoint?.();
    };
    // Commit the Cash Chip revision with its awards before resuming play.
    this.changeDeal({...deal,status:'made'}, true, () => this.ops.atomic ? this.ops.atomic(save) : save());
  }

  /** Field-wide status for the table snapshot and the lobby. */
  stats() {
    const alive = this.alivePlayers();
    return {
      handForHand: this.refreshBubble(),
      tables: this.flights.length,
      playersLeft: alive.length,
      humansLeft: alive.filter((p) => !p.isBot).length,
      finished: this.finished.length,
      winner: this.winner,
    };
  }

  refreshBubble() {
    // Shootout tables are never balanced or broken. Holding them for a joint bubble round
    // waited for a consolidation that cannot happen and froze the event at paid places + 1.
    if (this.tournament.mode === 'SHOOTOUT') { this.roundDue = null; this.tournament.handForHand = false; return false; }
    const remaining = this.flights.length > 1 ? this.playersRemaining() : 0;
    const paid = remaining ? this.payouts(remaining + this.finished.length).filter(p => p.amount > 0 || p.ticket).length : 0;
    // A forfeit can burst the bubble while another flight still owes its result.
    const active = (paid > 0 && remaining === paid + 1) ||
      (this.roundDue !== null && (!this.roundFinished() || this.pendingBusts().length > 0));
    if (!active) this.roundDue = null;
    else this.roundDue ??= new Set(); // drain hands already in progress before the first round
    // This check knows the money bubble only. The sweep's own barrier (this.handForHand) also
    // runs one player before a featured final table: its published status must survive here,
    // or every deal reported "not hand-for-hand" while tables were being held.
    this.tournament.handForHand = active || this.handForHand;
    return active;
  }

  roundTables() {
    return this.flights.filter(f => {
      const table = this.ops.table(f.id);
      return table && (table.handInProgress() || table.occupiedSeats().filter(s => s.player.stack > 0).length >= 2);
    }).map(f => f.id);
  }

  roundFinished() {
    if (this.anyHandInProgress()) return false;
    // A flight that may never deal again owes the round nothing. Waiting for it kept the last
    // bust unranked and froze the event at a Day 1 target, a satellite's seat count or the
    // survival time limit.
    if (this.dealingStopped()) return true;
    return !this.roundTables().some(id => this.roundDue?.has(id));
  }

  /** No further hand will be dealt: the field is at its stop, or the survival limit has passed. */
  dealingStopped(now = Date.now()) {
    const t = this.tournament;
    return this.fieldAtStop(now) || (!!t.timeLimitEndsAt && !t.survivalResolved && now >= t.timeLimitEndsAt);
  }

  /**
   * A Day 1 flight at its advance target, or a satellite at its seat count, deals no further
   * hand. Each then ends on the next sweep; without the stop a live field never had the idle
   * moment those checks wait for and simply played down to one player.
   */
  fieldAtStop(now = Date.now()) {
    if (this.winner || this.isLateRegOpen(now) || !this.anyHandDealt()) return false;
    const alive = this.alivePlayers().length; // every seat of a flight still in a hand counts
    if (this.tournament.phaseType === 'day1') {
      const field = Math.max(Number(this.tournament.entrants) || 0, alive + this.finished.length);
      return alive <= Math.max(1, Math.ceil(field * ((Number(this.tournament.day1AdvancePct) || 15) / 100)));
    }
    if (this.tournament.mode === 'SATELLITE' && this.tournament.satelliteAutoEnd) {
      const seats = this.payouts().filter((row) => !!row.ticket).length;
      return seats > 1 && alive <= seats;
    }
    return false;
  }

  canDeal(id) {
    // A new one-seat satellite table cannot deal. Leave a boundary for the
    // room sweep to move an opponent before another table can award tickets.
    if (this.tournament.targetStack && this.flights.some(f => {
      if (f.id === id) return false;
      const t = this.ops.table(f.id);
      if (!t || t.handNo || t.handInProgress()) return false;
      const seats = t.occupiedSeats();
      return seats.length === 1 && seats[0].player.stack > 0;
    })) return false;
    if (this.fieldAtStop()) return false;
    if(this.needsGoFinal())return false;
    if (!this.refreshBubble()) return true;
    if (this.roundFinished()) {
      // A rebuy window still open is an undecided bust: rank or refill it before the next round.
      if (this.pendingBusts().length || this.rebuyUndecided()) return false;
      // Give the normal room sweep a boundary at which every seat can move.
      const counts = this.flights.map(f => this.ops.table(f.id)?.occupiedSeats().length || 0);
      if (this.consolidationTarget() || Math.max(...counts) - Math.min(...counts) >= 2) return false;
      this.roundDue = new Set(this.roundTables());
    }
    return this.roundDue.delete(id);
  }

  /* -------------------------------- seating -------------------------------- */

  /**
   * Catch the blind clock up when the first flight of an event opens after its
   * scheduled start. Every flight shares the descriptor, so one clock rules all.
   */
  syncLevel(now = Date.now()) {
    if (this.adminPaused) return Number(this.tournament.level) || 1;
    return syncBlindClock(this.tournament, now);
  }

  pauseByAdmin(reason = '', now = Date.now()) {
    if (this.winner) return { ok: false, reason: 'finished' };
    if (!this.adminPaused) {
      this.adminPaused = true;
      this.adminPausedAt = now;
    }
    this.adminPauseReason = String(reason || '').trim().slice(0, 500);
    this.tournament.adminPaused = true;
    this.tournament.adminPausedAt = this.adminPausedAt;
    this.tournament.adminPauseReason = this.adminPauseReason;
    for (const f of this.flights) this.ops.broadcast?.(f.id);
    return { ok: true, paused: true, pausedAt: this.adminPausedAt, reason: this.adminPauseReason };
  }

  /** A restart keeps the hold. The clock keeps the time played before the pause, and counts on from the resume. */
  restoreAdminPause(snapshot, now) {
    this.adminPaused = true;
    this.adminPausedAt = now;
    this.adminPauseReason = String(snapshot.adminPause.reason || '');
    this.tournament.adminPaused = true;
    this.tournament.adminPausedAt = this.adminPausedAt;
    this.tournament.adminPauseReason = this.adminPauseReason;
    const startedAt = Number(snapshot.levelStartedAt);
    if (startedAt) this.tournament.levelStartedAt = resumeLevelStart(this.tournament, startedAt, Number(snapshot.adminPause.at), now);
  }

  resumeByAdmin(now = Date.now()) {
    if (this.winner) return { ok: false, reason: 'finished' };
    if (this.adminPaused && Number.isFinite(this.adminPausedAt) && Number.isFinite(this.tournament.levelStartedAt)) {
      this.tournament.levelStartedAt = resumeLevelStart(this.tournament, this.tournament.levelStartedAt, this.adminPausedAt, now);
    }
    this.adminPaused = false;
    this.adminPausedAt = null;
    this.adminPauseReason = '';
    delete this.tournament.adminPaused;
    delete this.tournament.adminPausedAt;
    delete this.tournament.adminPauseReason;
    for (const f of this.flights) {
      this.ops.table?.(f.id)?.maybeStart?.();
      this.ops.broadcast?.(f.id);
    }
    return { ok: true, paused: false };
  }

  /**
   * Start the blind clock at the event's real start: level 1 from `now`. A room
   * cached before the start (an early /play, a lobby view) must not count the
   * time it waited as blind levels.
   */
  startClock(now = Date.now()) {
    this.tournament.level = 1;
    this.tournament.levelStartedAt = now;
    // Seating can immediately call maybeStart before the first lifecycle sweep.
    // Prime the synchronized GG break barrier so a start inside :55–:00 never deals.
    if (this.tournament.payoutCurve === 'gg') {
      const brk = nextBreakWindow(this.tournament, now);
      this.tournament.activeBreak = brk?.active ? brk : null;
    }
  }

  /** Create a flight table if it is not open yet. */
  // Private callers pass { finalTable } (configured final table). Public Go-final callers pass a
  // boolean; by default a room already on its nine-seat Go final opens nine-seat tables.
  ensureFlight(index, options = {}) {
    const goFinal = typeof options === 'boolean' ? options : !!this.goFinalTable;
    const finalTable = typeof options === 'object' && !!options?.finalTable;
    const existing = this.flights.find((f) => f.index === index);
    if (existing) {
      const open = this.ops.table(existing.id);
      if (open) return open;
      // The table was closed underneath us (an admin close, an idle sweep):
      // forget the stale flight and open a fresh table at the same index.
      this.flights = this.flights.filter((f) => f.index !== index);
    }
    // A new Go final table replaces the remaining flights, including when the
    // last ordinary flight already used the configured index cap.
    if (index > this.maxTables + (finalTable || goFinal ? 1 : 0)) return null;
    this.syncLevel();
    const tableId = flightTableId(this.id, index);
    const table = this.ops.createTable({ tableId, index, tournament: this.tournament, room: this,
      finalTable: this.finalTable || finalTable, seats: goFinal ? GO_FINAL_SEATS : this.finalTable || finalTable ? this.finalSeats() : this.seats });
    if (!table) return null;
    table.roomPaused = () => this.dealPaused || this.mttDealHolds() || !!this.reseating || !!this.adminPaused;
    if (this.goPlaces) table.flip = false;
    table.canDealRound = () => this.canDeal(tableId);
    table.canClearBusts = () => !this.refreshBubble() || this.roundFinished() ||
      table.occupiedSeats().every(s => s.player.stack > 0 || this.isFinished(s.player.id));
    this.flights.push({ index, id: tableId });
    this.flights.sort((a, b) => a.index - b.index);
    return table;
  }

  /**
   * Seat a human. Humans fill a flight before another one is opened, even when
   * that flight is already full of bots: a bot makes room. `fillBots` (default
   * true) tops the flight up with bots. Returns the table id
   * so the caller can send the client there. With `preserveBots`, every existing
   * competitor keeps its seat and chips; an additional flight opens when needed.
   */
  seat(player, { stack, fillBots = true, preserveBots = false } = {}) {
    const field = preserveBots ? this.entrantField([player]) : fillBots ? null : this.humanField([player]);
    const placed = this.allocate(player, stack, field, false, preserveBots);
    if (!placed.ok || placed.reconnect) return placed.response;
    const { table } = placed;
    // Keep a free event's flight full the way the single-table tournament did;
    // an event with prize money never gets bots (`fillBots: false`).
    const free = table.cfg.seats - table.occupiedSeats().length;
    if (fillBots && !preserveBots && free > 0) {
      table.fillBots(free);
      this.rememberFlipBots(table);
    }
    table.maybeStart();
    this.ops.broadcast(table.cfg.id);
    return placed.response;
  }

  /**
   * Seat the whole registered field at the scheduled start, online or not.
   * The field is spread evenly over the flights it needs (8 players start
   * 4 + 4, not 6 + 2); a late registrant joins the shortest open flight. Each
   * registrant arrives away and sitting out: an elimination table still deals them in and
   * auto-folds or auto-checks for them until they open the table. No bots are
   * added; the sweep balances the real field across its flights.
   *
   * @param {Array<{id: number|string, nick: string, avatar?: string}>} registrants
   * @param {{stack?: number}} [options]
   * @returns {{seated: Array<{id, tableId, index, seat, reconnect: boolean}>, failed: Array<{id, error}>}}
   */
  seatRegistrants(registrants, { stack } = {}) {
    const seated = [];
    const failed = [];
    const touched = new Set();
    // Private scheduled-bot formats (notably Mystery Battle) fill each flight
    // before opening the next. Human fields retain the public randomized,
    // balanced seat draw below.
    const scheduledBatch = (registrants || []).length > 0 && registrants.every(registrant => registrant.scheduleBot);
    const field = scheduledBatch ? null : this.entrantField(registrants || []);
    // Preserve registration priority for legacy fields above today's event cap:
    // draw seats for admitted entries, never draw which entries get refunded.
    let available = this.maxTables * this.seats - this.entrantField([]);
    const draw = (registrants || []).filter(r => {
      if (this.tableOf(r.id) || available-- > 0) return true;
      failed.push({ id: r.id, error: 'This tournament is full' });
      return false;
    });
    for (let i = draw.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [draw[i], draw[j]] = [draw[j], draw[i]];
    }
    if (this.flipping) this.reseating = true;
    try {
      for (const registrant of draw) {
        const placed = this.allocate(registrant, registrant.goStack ?? stack, field, true, true);
        if (!placed.ok) {
          failed.push({ id: registrant.id, error: placed.response.error });
          continue;
        }
        const { response, table } = placed;
        if (!response.reconnect) {
          // N-Stack: the stacks the player chose to start with go into play at once.
          const extraStacks = (Number(this.tournament.nStacks) || 1) > 1 ? Math.floor(Number(registrant.startStacks) || 1) - 1 : 0;
          if (extraStacks > 0) table.applyReserveStack(registrant.id, Number(this.tournament.startingStack) || stack, extraStacks);
          const sat = table.seatOf(registrant.id)?.player;
          if (sat && !registrant.scheduleBot) Object.assign(sat, { away: true, sittingOut: true });
        }
        touched.add(table.cfg.id);
        seated.push({
          id: registrant.id,
          tableId: response.tableId,
          index: response.index,
          seat: response.seat,
          reconnect: !!response.reconnect,
        });
      }
    } finally { if (this.flipping) this.reseating = false; }
    for (const tableId of touched) {
      this.ops.table(tableId)?.maybeStart();
      this.ops.broadcast(tableId);
    }
    const order = new Map((registrants || []).map((r, i) => [r.id, i]));
    seated.sort((a, b) => order.get(a.id) - order.get(b.id));
    return { seated, failed };
  }

  /** Humans already seated plus the registrants who still need a seat. */
  humanField(registrants) {
    const seated = this.flights.reduce((sum, flight) => sum + (this.ops.table(flight.id)?.humans().length || 0), 0);
    const newcomers = new Set(registrants.filter((r) => !this.tableOf(r.id)).map((r) => r.id));
    return seated + newcomers.size;
  }

  /** Every seated competitor retains its chips when a registered entrant joins. */
  entrantField(registrants) {
    const seated = this.flights.reduce((sum, flight) => sum + (this.ops.table(flight.id)?.occupiedSeats().length || 0), 0);
    const newcomers = new Set(registrants.filter(p => !this.tableOf(p.id)).map(p => p.id));
    return seated + newcomers.size;
  }

  rememberFlipBots(table) {
    if (!this.flipping || this.flipRound !== 1) return;
    for (const {player} of table.occupiedSeats()) {
      if (!player.isBot || this.flipRoster.some(p => p.id === player.id)) continue;
      this.flipRoster.push({id:player.id, nick:player.nick, isBot:true, scheduleBot:!!player.scheduleBot, stack:table.cfg.max_buyin, index:this.flightIndexOf(table.cfg.id)});
    }
  }

  /**
   * Open as many flights as `count` bots need and fill them (demo events with no
   * registrants yet). Humans who join later take a bot's seat through `seat()`.
   * `names` (optional) are the bots' nicknames in seating order. Returns how many
   * bots were seated.
   */
  seedBots(count, names = []) {
    if (this.winner || this.goPlaces || this.deal || this.flipRound > 1) return 0;
    let remaining = Math.max(0, Math.floor(Number(count) || 0));
    let seeded = 0;
    for (let index = 1; remaining > 0 && index <= this.maxTables; index++) {
      const table = this.ensureFlight(index);
      if (!table) break;
      const free = table.cfg.seats - table.occupiedSeats().length;
      const added = free > 0 ? table.fillBots(Math.min(free, remaining), names.slice(seeded)) : 0;
      this.rememberFlipBots(table);
      remaining -= added;
      seeded += added;
      table.maybeStart();
      this.ops.broadcast(table.cfg.id);
    }
    return seeded;
  }

  /**
   * Find (or open) the flight for one player and sit them there. An already
   * seated player gets their existing seat back with `reconnect: true`.
   * With `field` (the humans the flights must hold) the player goes to the
   * shortest of the flights that field needs; without it a flight fills first.
   * `preserveBots` counts bot competitors as occupied seats and prevents eviction.
   */
  allocate(player, stack, field = null, batch = false, preserveBots = false) {
    // Private callers historically passed an options object; retain that API
    // while accepting the public field/batch form used by scheduled seating.
    if (field && typeof field === 'object') {
      ({ deferStart: batch = false, preserveBots = false } = field);
      field = null;
    }
    const refuse = (error) => ({ ok: false, response: { ok: false, error } });
    if (this.winner) return refuse('This tournament has finished');
    const seated = this.tableOf(player.id);
    if (seated) {
      return {
        ok: true,
        reconnect: true,
        table: seated,
        response: {
          ok: true,
          tableId: seated.cfg.id,
          index: this.flightIndexOf(seated.cfg.id),
          seat: seated.seatOf(player.id)?.index ?? null,
          reconnect: true,
        },
      };
    }
    if (this.deal || this.goPlaces || this.flipping && (this.flipRound > 1 || this.flipRoster.some(p => p.id === player.id)))
      return refuse('Tournament entries are closed');
    const humansByIndex = new Map();
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      humansByIndex.set(flight.index, table ? (preserveBots ? table.occupiedSeats().length : table.humans().length) : 0);
    }
    const priorBust = this.finished.find(f => f.id === player.id);
    const previous = priorBust?.tableId;
    const flightSeats = this.finalTable ? this.finalSeats() : this.seats;
    const flightCap = this.finalTable ? 1 : this.maxTables;
    const alternate = previous && this.flights.find(f => f.id !== previous && humansByIndex.get(f.index) < flightSeats);
    let index = alternate?.index ?? (field == null
      ? nextFlightIndex(humansByIndex, flightSeats, flightCap)
      : spreadFlightIndex(humansByIndex, field, flightSeats, flightCap));
    if (this.flipping && this.anyHandDealt()) {
      // Join a contested table; a fresh flight could advance its only entrant without a hand.
      index = this.flights.map(f => this.ops.table(f.id)).filter(t => t &&
        t.occupiedSeats().length < this.seats && t.occupiedSeats().filter(s => s.player.stack > 0 || s.player.inHand).length >= 2)
        .sort((a,b) => a.occupiedSeats().length - b.occupiedSeats().length)[0]?.cfg.flightIndex;
    }
    if (index == null) return refuse('This tournament is full');
    const table = this.ensureFlight(index);
    if (!table) return refuse('No table available');
    if (table.occupiedSeats().length >= table.cfg.seats) {
      if (preserveBots) return refuse('No seat available at this table');
      const bots = this.flipping ? table.occupiedSeats().filter(s => s.player.isBot).map(s => s.player.id) : [];
      if (!this.ops.evictBot(table, { disposableOnly: true })) return refuse('No seat available at this table');
      this.flipRoster = this.flipRoster.filter(p => !bots.includes(p.id) || table.seatOf(p.id));
    }
    const hold = table.holdStart;
    if (batch) table.holdStart = true;
    let result;
    try {
      // A re-entry at the same table takes a different seat when one is free.
      const avoid = previous === table.cfg.id ? priorBust.seat : null;
      result = table.sit({ id: player.id, nick: player.nick, avatar: player.avatar || '', isBot:!!player.scheduleBot, scheduleBot:!!player.scheduleBot }, drawSeat(table, null, avoid), stack);
    } finally { table.holdStart = hold; }
    if (!result.ok) return { ok: false, response: result };
    if (this.flipping) this.flipRoster.push({id:player.id,nick:player.nick,avatar:player.avatar,scheduleBot:!!player.scheduleBot,stack:stack ?? table.cfg.max_buyin,index});
    return { ok: true, table, response: { ok: true, tableId: table.cfg.id, index, seat: result.seat } };
  }

  /* ------------------------------ elimination ------------------------------ */

  /**
   * Record a bust across the whole field: places run from the field size down,
   * so the first player out of a twelve-player event finishes 12th, not 6th.
   *
   * Every busted player waiting to be cleared on any settled flight is ranked
   * in the same pass, so busts that land together on different tables get
   * unique places: the smaller starting stack finishes lower, then the seat
   * farther clockwise from its button (see `compareBustOrder`). A table that
   * reports a player the room already ranked gets `null`.
   */
  onBust(tableId, player) {
    if (this.winner || this.flipping) return null;
    const entryNumber = this.entryNumber(player.id);
    if (this.isFinished(player.id, entryNumber)) return null;
    const pending = this.pendingBusts(tableId);
    if (!pending.some((bust) => bust.id === player.id)) {
      // Reported by a table the room cannot see as settled: rank it first (lowest).
      pending.unshift({ id: player.id, nick: player.nick, tableId, startStack: -1, seatOrder: Infinity, flightIndex: Infinity, entryNumber });
    }
    this.ops.onBustGroup?.(pending, this.finished.length);
    const ordered = [...pending].sort(compareBustOrder);
    const remaining = this.playersRemaining() + (this.tableOf(player.id) ? 0 : 1);
    const field = remaining + this.finished.length;
    this.ops.beforeBustBatch?.(remaining - ordered.length);
    const records = ordered.map((bust, i) => this.recordBust(bust, remaining - i, field));
    return records.find((record) => record.id === player.id) || null;
  }

  /**
   * A player who leaves the event (leave_table, a forfeit) is out exactly like a
   * bust, ranked across the whole field. Players already busted and waiting to
   * be ranked normally finish below the leaver. During an unfinished synchronized
   * round, the forfeit is immediate and the round’s busts are ranked together later. Call it
   * while the leaver is still seated. The last player left in the field wins
   * instead. Returns { keepSeat: true } for a pending round bust, the finish record, or null when
   * they were already ranked.
   */
  onLeave(tableId, player, { holdSeat = true } = {}) {
    if (this.winner || this.isFinished(player.id)) return null;
    if (this.flipping) {
      this.flipRoster = this.flipRoster.filter(p => p.id !== player.id);
      this.flipBank = this.flipBank.filter(p => p.id !== player.id);
      return null;
    }
    if (this.deal?.status === 'settling') this.settleDeal();
    if (this.deal?.status === 'voting') this.changeDeal(null, false);
    // The leaver is still seated here, so they are taken out of the field by hand.
    this.voidDealOnFieldChange(this.alivePlayers().filter((p) => p.id !== player.id));
    if (this.refreshBubble() && !this.roundFinished() && this.playersRemaining() > 1) {
      // A settled zero stack is already a bust; keep its seat for joint ranking,
      // unless the table is closing and the seat cannot be held.
      if (holdSeat && player.stack === 0 && this.pendingBusts().some(b => b.id === player.id)) return { keepSeat: true };
      const remaining = this.playersRemaining();
      return this.recordBust({ id: player.id, nick: player.nick, tableId }, remaining, remaining + this.finished.length);
    }
    const [earlier] = this.pendingBusts().filter((bust) => bust.id !== player.id);
    if (earlier) this.onBust(earlier.tableId, earlier);
    if (this.isFinished(player.id)) return this.finished.find((record) => record.id === player.id);
    // Everyone else is out: the leaver cannot finish below anyone, so they win the event.
    if (this.playersRemaining() === 1 && this.tableOf(player.id)) {
      // A lone entrant leaving before any play forfeits; nobody won anything.
      if (!this.finished.length && !this.anyHandDealt()) return null;
      // A Day 1 flight crowns nobody: the last player to leave is out like any other.
      if (this.tournament.phaseType === 'day1') return this.onBust(tableId, player);
      return this.crown({ id: player.id, nick: player.nick, tableId });
    }
    return this.onBust(tableId, player);
  }

  recordBust(bust, place, field) {
    const payouts = this.payouts(field);
    const dealAward = this.goDeal?.completed?.awards.find(p=>p.id===bust.id)?.amount
      ?? mttDealAward(this.mttDeal, bust.id);
    // G5 first: a finish in the money means the field reached it, so registration closes before
    // the award is read. Waiting for the sweep recorded such a finish as a deferred zero, which a
    // freezeout never settles again.
    this.closeLateRegAtItm(place, payouts.length);
    const lateOpen = this.isLateRegOpen();
    // G4: While late registration is still open on a GG-rules event, payouts are not final yet.
    const payout = dealAward ?? (this.tournament.deferPayoutsDuringLateReg && lateOpen ? 0 : payoutFor(payouts, place));
    const record = { id: bust.id, nick: bust.nick, place, payout, tableId: bust.tableId,
      ...(typeof this.ops.entryNumber === 'function' ? { entryNumber: bust.entryNumber ?? this.entryNumber(bust.id) } : {}) };
    if (this.tournament.reentry_max) record.seat = this.ops.table(bust.tableId)?.seatOf(bust.id)?.index;
    this.ops.persistBust({
      tournamentId: this.id, tableId: bust.tableId, playerId: bust.id, nick: bust.nick, place, payout,
      ticket: ticketFor(payouts, place), // a satellite seat below 1st
    });
    this.finished.push(record);
    return record;
  }

  /** G5: on events that close late registration in the money, close it once the field is there. */
  closeLateRegAtItm(playersRemaining, paidPlaces, now = Date.now()) {
    if (!this.tournament.lateRegItmClose) return false;
    if (!shouldCloseLateRegAtItm({ playersRemaining, paidPlaces, lateRegOpen: this.isLateRegOpen(now) })) return false;
    this.tournament.registrationClosesAt = now;
    this.ops.onLateRegClosed?.(this, { reason: 'itm', now });
    return true;
  }

  isLateRegOpen(now = Date.now()) {
    const closesAt = Number(this.tournament.registrationClosesAt);
    return Number.isFinite(closesAt) && closesAt > 0 && now < closesAt;
  }

  entryNumber(playerId) {
    const value = this.ops.entryNumber?.(playerId);
    return Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : 1;
  }

  isFinished(playerId, entryNumber = this.entryNumber(playerId)) {
    return this.finished.some((record) => record.id === playerId
      && (record.entryNumber ?? 1) === entryNumber);
  }

  // Only final bullets occupy places. A new active player shifts the players
  // who busted after their previous elimination down one finishing position.
  updatePlacesAfterEntry(id) {
    const prior = this.finished.findIndex(record => record.id === id);
    if (prior >= 0) this.finished.splice(prior,1);
    for (let i = Math.max(0,prior); i < this.finished.length; i++) this.finished[i].place++;
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (table) table.finished = this.finished.filter(record => record.tableId === flight.id).map(record => ({...record}));
    }
  }

  // Another flight may already have ranked this hand. Otherwise project the same
  // simultaneous-bust order as onBust, before clearing seats or paying prizes.
  knockoutPlace(id) {
    const ranked = this.finished.find(record => record.id === id);
    if (ranked) return ranked.place;
    const index = this.pendingBusts().sort(compareBustOrder).findIndex(bust => bust.id === id);
    return this.playersRemaining() - Math.max(0, index);
  }

  /** Seated players not yet recorded out: the places still to be given. */
  playersRemaining() {
    let count = 0;
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (!table) continue;
      count += table.occupiedSeats().filter((seat) => seat.player && !this.isFinished(seat.player.id)).length;
    }
    return count;
  }

  /**
   * Players with no chips at a flight whose hand is over, not yet ranked.
   * They are out; their table clears the seat on its next tick.
   */
  pendingBusts(reportingTable) {
    const pending = [];
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (!table || table.handInProgress()) continue;
      const size = Number(table.cfg?.seats) || 1;
      const button = Number.isInteger(table.button) ? table.button : -1;
      for (const seat of table.occupiedSeats()) {
        const p = seat.player;
        // Another flight may still be deciding a busted player's rebuy.
        if (flight.id !== reportingTable && table.hooks?.mayRebuy?.(table,p) && !p?.isBot) continue;
        if (!p || hasChipsBehind(p) || this.isFinished(p.id, this.entryNumber(p.id))) continue;
        pending.push({
          id: p.id,
          nick: p.nick,
          tableId: flight.id,
          startStack: Number(table.handStartStack?.[p.id]) || 0,
          seatOrder: (((seat.index - button - 1) % size) + size) % size,
          flightIndex: flight.index,
          entryNumber: this.entryNumber(p.id),
        });
      }
    }
    return pending;
  }

  /**
   * Everyone still in the event. A player with no chips is only out once their
   * table has settled: mid-hand an all-in player has 0 behind but is very much
   * still in, so a table with a running hand counts all of its seats.
   */
  alivePlayers() {
    const alive = [];
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (!table) continue;
      const handLive = table.handInProgress();
      for (const seat of table.occupiedSeats()) {
        const p = seat.player;
        if (!p) continue;
        if (handLive || hasChipsBehind(p)) {
          alive.push({ id: p.id, nick: p.nick, isBot: !!p.isBot, scheduleBot: !!p.scheduleBot, stack: p.stack, bounty: p.bounty, tableId: flight.id, index: flight.index });
        }
      }
    }
    return alive;
  }

  anyHandInProgress() {
    return this.flights.some((flight) => this.ops.table(flight.id)?.handInProgress());
  }

  /**
   * Pre-deal barrier used by the live table scheduler. Once registration is
   * closed and the field fits the final table, don't start a fresh hand on an
   * idle flight while another flight is still settling; sweep() will promote
   * the existing table first. A formed final table is never blocked.
   */
  canStartHand(table) {
    const now = Date.now();
    // G13: Scheduled / synchronized break barrier
    if (this.tournament.activeBreak?.endAt > now || this.tournament.goBreak?.until > now) return false;
    // Time-limited survival: once the limit has passed, hands in progress finish and no new
    // one starts, so the cutoff can be taken.
    if (this.tournament.timeLimitEndsAt && !this.tournament.survivalResolved && now >= this.tournament.timeLimitEndsAt) return false;
    // G20: Pause dealing while an ICM deal proposal is pending hand settlement or awaiting votes.
    if (this.mttDealHolds(now)) return false;
    // G22: Pause dealing during Featured Final Table seat selection (auto-advancing bots/away/expired turns)
    if (this.tournament.fft?.seatPickActive) {
      // The table asking is about to deal: it must not be started from in here as well.
      this.advanceFftSeatPick(now, { start: false });
      if (this.tournament.fft?.seatPickActive) return false;
    }
    // Shootout: a flight with only 1 survivor waits for other tables to finish the round
    if (this.tournament.mode === 'SHOOTOUT' && table && table.occupiedSeats().filter((s) => s.player && s.player.stack > 0).length <= 1) {
      return false;
    }
    // G14: Hand-for-hand bubble synchronization across multi-table flights
    if (this.handForHand && table) {
      const activeFlights = this.flights
        .map((f) => this.ops.table(f.id))
        .filter((t) => t && t.occupiedSeats().length >= 2);
      if (activeFlights.length >= 2) {
        if (this.h4hDealt.has(table.cfg.id)) {
          // Wait until every active flight has dealt and finished the current synchronized round.
          const allDone = activeFlights.every((t) => this.h4hDealt.has(t.cfg.id) && !t.handInProgress());
          if (!allDone) return false;
          this.h4hDealt.clear();
        }
        this.h4hDealt.add(table.cfg.id);
      } else {
        this.handForHand = false;
        this.tournament.handForHand = false;
        this.tournament.handForHandReason = null;
        this.h4hDealt.clear();
      }
    }
    if(this.tournament.mysteryBattle){
      table.battleDealSeats=null;
      if(this.finalTable)return true;
      const others=this.flights.map(f=>this.ops.table(f.id)).filter(Boolean);
      const alive=this.alivePlayers().length;
      const started=this.anyHandDealt()||this.finished.length>0||!!this.shootoutTable;
      if((!started && alive<18)||alive<=9)return false;
      if(Date.now()>=this.tournament.mysteryBattleStartedAt+600000)
        return !!this.shootoutTable && table.cfg.id===this.shootoutTable;
      // At most nine can bust before the Rush-final barrier. Other live
      // hands have already reserved their possible eliminations.
      const reserved=others.filter(t=>t!==table&&t.handInProgress()).reduce((n,t)=>
        n+Math.max(0,t.occupiedSeats().filter(s=>s.player.inHand&&!s.player.folded).length-1),0);
      const capacity=Math.min(5,alive-9-reserved+1);
      if(capacity<2)return false;
      const order=table.readySeats().sort((a,b)=>(a.index-table.button-1+table.seats.length)%table.seats.length-(b.index-table.button-1+table.seats.length)%table.seats.length);
      table.battleDealSeats=new Set(order.slice(0,capacity).map(s=>s.index));
    }
    const finalSeats = this.finalFormationSeats();
    if (this.finalTable || !finalSeats || !table) return true;
    const closesAt = Number(this.tournament.registrationClosesAt);
    if (!closesAt || Date.now() < closesAt) return true;
    // A busted seat waiting for its post-hand tick is no longer in the field. Counting it let one
    // more hand be dealt after the field already fitted the final table.
    // A table that still owes the bubble round its hand deals it first. When the field shrank to
    // final-table size in the middle of a round, that table was barred here while the room
    // waited for its hand before forming the final table, and the event stood still for good.
    if (this.alivePlayers().length <= finalSeats && !this.roundDue?.has(table.cfg.id)) return false;
    return true;
  }

  /** A flight ran out of opponents; the room decides whether the event is over. */
  onFlightSettled() {
    this.sweep();
  }

  /**
   * The last player standing wins the whole field once play has started. The
   * guard keeps a freshly seated field from "winning" before a hand is dealt,
   * and covers a field emptied by forfeits rather than by busts.
   */
  checkWinner() {
    if (this.flipping) return null;
    if (this.winner) return this.winner;
    // A Day 1 flight has no champion and pays nothing: it ends by qualification, which waits for
    // late registration to close. A lone survivor before that is kept, not crowned with prize
    // money that belongs to the Final Phase.
    if (this.tournament.phaseType === 'day1') return null;
    // A Final Phase takes no registrations. One that starts with a single qualifier can never
    // deal a hand, so that player is the winner now instead of waiting for play that cannot start.
    const loneFinalist = this.tournament.phaseType === 'final' && this.flights.length > 0
      && !this.anyHandInProgress() && this.alivePlayers().length === 1;
    if (!this.goPlaces && !this.finished.length && !this.anyHandDealt() && !loneFinalist
      && !(this.tournament.flipGoFinal && this.tournament.goQualifiers===1)) return null;
    // Chips leave the stack when they are bet, so wait for every table to be
    // between hands before calling anyone the last player standing.
    if (this.anyHandInProgress()) return null;
    // The final hand is resolved only once its table cleared the post-hand
    // delay and every bust from it is ranked, so 2nd place is always paid.
    if (this.anyHandPending() || this.pendingBusts().length) return null;
    const alive = this.alivePlayers();
    if(this.tournament.targetStack && alive.length<=1){
      // The one entrant left, if any: the server gives the entry back when no hand dealt them in.
      this.ops.closeTargetSatellite(alive);
      this.winner={targetComplete:true,prize:0};
      for(const f of this.flights){const table=this.ops.table(f.id);if(table){table.holdStart=true;table.tournament.winner=this.winner;}}
      this.closeEmptyFlights();
      return this.winner;
    }
    // G10: Multi-seat satellite automatically ends when surviving players <= seats awarded.
    if (this.tournament.mode === 'SATELLITE' && this.tournament.satelliteAutoEnd && !this.isLateRegOpen()) {
      const seatsAwarded = this.payouts().filter((row) => !!row.ticket).length;
      if (seatsAwarded > 1 && alive.length > 0 && alive.length <= seatsAwarded) {
        const winners = alive.map((p, idx) => ({
          id: p.id, nick: p.nick, place: idx + 1, prize: 0, ticket: this.tournament.ticket || 'Satellite seat', tableId: p.tableId,
        }));
        if (typeof this.ops.persistSatelliteWinners === 'function') {
          this.ops.persistSatelliteWinners({ tournamentId: this.id, winners });
        } else {
          for (const w of winners) {
            this.ops.persistWinner({ tournamentId: this.id, playerId: w.id, nick: w.nick, prize: 0, tableId: w.tableId, place: w.place });
          }
        }
        this.winner = { ...winners[0], satelliteWinners: winners };
        for (const f of this.flights) {
          const table = this.ops.table(f.id);
          if (table) { table.holdStart = true; table.tournament.winner = this.winner; }
        }
        this.closeEmptyFlights();
        return this.winner;
      }
    }
    // Nobody left at all: the room lost its seats (a wiped bot flight, a restore of empty
    // flights). It can never deal again, so it is settled here instead of resaving forever.
    // Only while a live table still exists and is empty: with no table left (a shutdown drops
    // them so the snapshot can restore the seats) nothing is known to be lost.
    if (alive.length === 0) return this.flights.length ? this.settleEmptyField() : null;
    if (alive.length !== 1) return null;
    return this.crown(alive[0]);
  }

  /**
   * End a started room that has no player left (its seats were lost, e.g. across a restart).
   * Nobody is crowned: the players whose seats vanished never busted, so handing 1st to the
   * last recorded bust would pay a finish nobody earned. `closeAbandoned` pays the recorded
   * finishes; it returns false when players are still owed, and the room is then held for
   * reconciliation, asked only once.
   */
  settleEmptyField() {
    if (this.reseating || this.emptyFieldHeld) return null;
    if (this.ops.closeAbandoned?.({ tournamentId: this.id }) === false) {
      this.emptyFieldHeld = true;
      return null;
    }
    this.winner = { abandoned: true, prize: 0 };
    this.holdFlightsForWinner();
    this.closeEmptyFlights();
    return this.winner;
  }

  holdFlightsForWinner() {
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (!table) continue;
      table.holdStart = true;
      if (table.tournament) table.tournament.winner = this.winner;
    }
  }

  /**
   * Record `winner` ({ id, nick, tableId }) as 1st place and close the event. Crowning twice
   * is a no-op.
   */
  crown(winner) {
    if (this.winner) return this.winner;
    this.rankUnfinishedBeforeCrown(winner.id);
    const full = this.goDeal?.completed?.awards.find(p=>p.id===winner.id)?.amount
      ?? this.mttDeal?.completed?.awards.find((p) => p.id === winner.id)?.amount
      ?? payoutFor(this.payouts(), 1);
    const finish = {
      id: winner.id,
      nick: winner.nick,
      prize: full,
      tableId: winner.tableId,
      place: 1,
    };
    this.ops.persistWinner({
      tournamentId: this.id,
      playerId: winner.id,
      nick: winner.nick,
      prize: finish.prize,
      tableId: winner.tableId,
      place: 1,
    });
    this.winner = finish;
    this.closeEmptyFlights();
    return this.winner;
  }

  /**
   * Before a champion is crowned, every other player still owed a place gets it, paid like any
   * bust: a 0-stack seat no bust pass ranked (a restart in the final hand, a seat hidden by its
   * rebuy window), or a Go qualifier whose seat was lost. They take the open places from the
   * bottom up, worst finish first. A player already ranked is never ranked or paid again.
   */
  rankUnfinishedBeforeCrown(championId) {
    const unranked = [...this.lostGoQualifiers(championId), ...this.unrankedZeroStacks(championId)];
    if (!unranked.length) return;
    const field = this.finished.length + unranked.length + 1;
    const taken = new Set(this.finished.map((record) => record.place));
    const open = [];
    for (let place = field; place >= 2 && open.length < unranked.length; place -= 1) {
      if (!taken.has(place)) open.push(place);
    }
    unranked.slice(0, open.length).forEach((bust, i) => this.recordBust(bust, open[i], field));
  }

  /** Seated players with nothing behind, not ranked yet, lowest finish first. */
  unrankedZeroStacks(championId) {
    const busts = [];
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (!table) continue;
      const size = Number(table.cfg?.seats) || 1;
      const button = Number.isInteger(table.button) ? table.button : -1;
      for (const seat of table.occupiedSeats()) {
        const p = seat.player;
        if (!p || p.id === championId || hasChipsBehind(p) || this.isFinished(p.id)) continue;
        busts.push({
          id: p.id, nick: p.nick, tableId: flight.id,
          startStack: Number(table.handStartStack?.[p.id]) || 0,
          seatOrder: (((seat.index - button - 1) % size) + size) % size,
          flightIndex: flight.index,
          entryNumber: this.entryNumber(p.id),
        });
      }
    }
    return busts.sort(compareBustOrder);
  }

  /** Go qualifiers neither seated nor ranked (their seat was lost), smallest banked stack first. */
  lostGoQualifiers(championId) {
    if (!this.goPlaces) return [];
    return this.flipBank
      .filter((p) => p.id !== championId && !this.isFinished(p.id) && !this.tableOf(p.id))
      .map((p) => ({ id: p.id, nick: p.nick, tableId: null, startStack: Number(p.stack) || 0, seatOrder: 0, flightIndex: 0 }))
      .sort(compareBustOrder);
  }

  /** A flight between hands whose showdown delay has not run out yet. */
  anyHandPending() {
    return this.flights.some((flight) => Number(this.ops.table(flight.id)?.nextHandAt) > 0);
  }

  /**
   * Whether a knockout adds to the winner's own bounty: on the seat (progressive formats), or in
   * the funded ledger, which pays half of a PKO head and adds the other half to the winner's.
   * A Mystery event in that ledger carries nothing: its heads are zero and it pays envelopes.
   */
  carriesBountiesForward() {
    const t = this.tournament;
    return !!t.progressiveBounty || (t.mode === 'BOUNTY' && typeof t.settleBounty === 'function');
  }

  /**
   * A flight whose last hand busted someone still owes its winners their carried bounties until
   * the post-hand tick clears that seat. A winner moved before that tick can bust at another
   * table first, and is then paid for from a bounty that has not grown yet; the tick can be far
   * off, since a rebuy offer delays it. A hand without a knockout owes nothing, so the flight
   * can be balanced during its delay.
   */
  owesBountyTick(table) {
    return this.carriesBountiesForward() && Number(table?.nextHandAt) > 0
      && table.occupiedSeats().some((seat) => Number(seat.player?.stack) <= 0);
  }

  anyHandDealt() {
    return this.flights.some((flight) => {
      const table = this.ops.table(flight.id);
      return table && Number(table.handNo) > 0;
    });
  }

  /* ------------------------- balancing and breaks ------------------------- */

  /**
   * Break the tables the field no longer needs, run one balance pass and break
   * every short table that can be absorbed. Players in a running hand are never
   * moved; the next sweep retries.
   */
  battleRushMove(from,id){
    if(this.finalTable||!this.tournament.mysteryBattle||this.shootoutTable||Date.now()>=this.tournament.mysteryBattleStartedAt+600000)return false;
    const src=this.ops.table(from),p=src?.seatOf(id)?.player;
    if(!p||!p.folded||p.stack<=0||this.playersRemaining()<=9)return false;
    const tables=this.flights.map(f=>this.ops.table(f.id)).filter(t=>t&&t!==src&&t.occupiedSeats().length<t.cfg.seats && !(t.ghosts||[]).some(g=>g.id===id));
    const dst=tables.sort((a,b)=>b.occupiedSeats().length-a.occupiedSeats().length)[0];
    return dst?!!this.movePlayer({playerId:id,from,to:dst.cfg.id},'rush'):false;
  }

  battleCutoff(){
    if(!this.tournament.mysteryBattle||this.finalTable||Date.now()<this.tournament.mysteryBattleStartedAt+600000)return false;
    if(this.shootoutTable){
      const table=this.ops.table(this.shootoutTable);
      if(this.alivePlayers().length<=9&&!this.anyHandInProgress()&&!this.anyHandPending())return false;
      if(table?.actor!=null)table.act(table.actor,'allin');
      return true;
    }
    if(this.anyHandInProgress()||this.anyHandPending()||this.pendingBusts().length)return true;
    const live=this.alivePlayers().sort((a,b)=>b.stack-a.stack||Number(a.id)-Number(b.id));
    if(live.length<=9)return false;
    const tbl=this.ensureFlight(1+Math.max(...this.flights.map(f=>f.index)));
    if(!tbl)return true;
    const contestants=live.slice(8);
    tbl.cfg.seats=Math.max(tbl.cfg.seats,contestants.length);
    while(tbl.seats.length<tbl.cfg.seats)tbl.seats.push({index:tbl.seats.length,player:null});
    tbl.holdStart=true;tbl.rush=false;
    this.shootoutTable=tbl.cfg.id;
    for(const p of contestants){
      if(!this.movePlayer({playerId:p.id,from:p.tableId,to:tbl.cfg.id},'shootout'))throw Error('Could not seat shootout contender');
    }
    tbl.tournament.mysteryBattleStage='shootout';
    tbl.holdStart=false;tbl.maybeStart();return true;
  }

  /** Synchronize GGPoker tournament lifecycle: breaks, ITM late-reg close, Mystery unlock, H4H, N-Stack, Survival, Shootout. */
  syncLifecycle(now = Date.now()) {
    const alive = this.alivePlayers();
    const payouts = this.payouts();
    const paidPlaces = payouts.length;
    this.tournament.playersLeft = alive.length;
    this.tournament.payouts = payouts;

    // G13: Scheduled / synchronized hourly breaks + add-on break window
    // Only GG-curve events take the synchronized break. A legacy event with the same break
    // settings keeps its own start-relative clock; giving it this one too paused its blind
    // clock and, on barrier-covered formats, its dealing at :55.
    const brk = this.tournament.payoutCurve === 'gg' ? nextBreakWindow(this.tournament, now) : null;
    if (brk) {
      if (brk.active) {
        this.tournament.activeBreak = brk;
        this.tournament.nextBreakAt = null;
        if (this.tournament.addonChips > 0 && !this.tournament.addonBreakClosed) {
          const level = Number(this.tournament.level) || 1;
          const rebuyUntil = Number(this.tournament.rebuyUntilLevel) || 0;
          if (!rebuyUntil || level >= rebuyUntil) { this.tournament.addonOpen = true; this.tournament.addonOffered = true; }
        }
      } else {
        // The add-on was offered in a break that is now over: it is closed for good. The offered
        // flag is saved, so this also holds when the room was restored after that break ended.
        if ((this.tournament.activeBreak && this.tournament.addonOpen) || (this.tournament.addonOffered && !this.tournament.addonBreakClosed)) {
          this.tournament.addonOpen = false;
          this.tournament.addonBreakClosed = true;
        }
        this.tournament.activeBreak = null;
        this.tournament.nextBreakAt = brk.startAt;
      }
    }

    // Rebuy window status (G7)
    if (this.tournament.rebuyMax != null && this.tournament.rebuyMax !== 0) {
      const level = Number(this.tournament.level) || 1;
      const until = Number(this.tournament.rebuyUntilLevel) || 6;
      this.tournament.rebuyOpen = level <= until && !this.winner;
    }

    // G5: Late registration closes early when field hits ITM
    this.closeLateRegAtItm(alive.length, paidPlaces, now);

    // Once registration is closed (by the clock or in the money) the places are final. Finishes
    // recorded while it was open are handed over again: what depends on a final place, such as
    // Bubble Protection, could not be decided for them then and was otherwise never revisited.
    if (!this.placesFinalNotified && !this.isLateRegOpen(now) && this.anyHandDealt()) {
      this.placesFinalNotified = true;
      this.ops.onPlacesFinal?.(this, { finished: this.finished.map((finish) => ({ ...finish })) });
    }

    // N-Stack: auto-deploy all remaining reserve stacks once late reg closes
    if ((Number(this.tournament.nStacks) || 1) > 1 && !this.reservesDeployed && !this.isLateRegOpen(now)) {
      this.reservesDeployed = true;
      const perStack = Number(this.tournament.startingStack) || 10_000;
      for (const flight of this.flights) {
        const table = this.ops.table(flight.id);
        if (!table) continue;
        for (const seat of table.occupiedSeats()) {
          if (seat.player && seat.player.reserveStacks > 0) {
            table.applyReserveStack(seat.player.id, perStack, seat.player.reserveStacks);
          }
        }
      }
    }

    // G9: Funded Mystery Bounty ITM unlock & fixed envelope pool initialization
    // A busted seat still awaiting its post-hand tick is an unranked knockout from before the
    // money. Counting only live stacks opened the envelopes for it and ran them out early.
    const unranked = this.playersRemaining();
    // A bounty-only event still opens its funded envelopes at the scheduled cutoff.
    // Do not turn that cutoff into zero-value places on the cash ladder.
    const mysteryPlaces = paidPlaces || (this.tournament.mysteryFunded ? ggPaidPlaces(this.tournament.entrants) : 0);
    if (this.tournament.mysteryFunded && !this.tournament.mysteryItmUnlocked && !this.isLateRegOpen(now) && alive.length > 0 && unranked <= mysteryPlaces) {
      if (!this.tournament.mysteryPool) {
        const bountyPool = Number(this.tournament.mysteryBountyPool)
          || Math.max(0, (Number(this.tournament.entrants) || alive.length) * (Number(this.tournament.bounty) || 0));
        this.tournament.mysteryPool = buildMysteryEnvelopePool(bountyPool, Math.max(1, unranked - 1));
      }
      this.tournament.mysteryItmUnlocked = true;
      this.ops.onMysteryItmUnlocked?.(this);
    }

    // G8: ITM-only bounty unlock
    if (this.tournament.bountyVariant === 'itm_only' && !this.tournament.bountyItmUnlocked && !this.isLateRegOpen(now) && alive.length > 0 && alive.length <= paidPlaces) {
      this.tournament.bountyItmUnlocked = true;
      for (const flight of this.flights) {
        const table = this.ops.table(flight.id);
        if (!table) continue;
        for (const seat of table.occupiedSeats()) {
          const p = seat.player;
          if (p && p.pendingBounty > 0) {
            const amt = p.pendingBounty;
            p.pendingBounty = 0;
            this.ops.onReleasePendingBounty?.(this, { playerId: p.id, nick: p.nick, amount: amt });
          }
        }
      }
    }

    // G14: Hand-for-hand synchronization: on the money bubble, and, in an event with a featured
    // final table, when the field is one player away from that table.
    const moneyBubble = paidPlaces > 0 && alive.length === paidPlaces + 1;
    const finalTableBubble = !!this.tournament.featuredFinalTable && this.finalFormationSeats() > 0
      && alive.length === this.finalFormationSeats() + 1;
    const h4hActive = !!this.tournament.handForHandEnabled
      && !this.isLateRegOpen(now)
      && this.flights.length >= 2
      && (moneyBubble || finalTableBubble);
    if (h4hActive !== this.handForHand) {
      this.handForHand = h4hActive;
      this.tournament.handForHand = h4hActive;
      this.h4hDealt.clear();
      // The first sweep can follow the opening deals. Those hands belong to round one.
      if (h4hActive) {
        for (const flight of this.flights) {
          if (this.ops.table(flight.id)?.handInProgress()) this.h4hDealt.add(flight.id);
        }
      }
    }
    this.tournament.handForHandReason = !h4hActive ? null : moneyBubble ? 'bubble' : 'final_table';
    this.tournament.bubbleLeft = paidPlaces > 0 && alive.length > paidPlaces ? alive.length - paidPlaces : 0;

    // G20: Generalized MTT ICM deal availability
    if (this.mttDeal?.allowed) {
      const snap = mttDealSnapshot(this.mttDeal, alive);
      this.tournament.dealAvailable = !!snap?.eligible && this.flights.length === 1 && !this.isLateRegOpen(now);
      this.tournament.dealState = snap;
    }

    // G22: Auto-advance bots, away/disconnected players, or expired turns in FFT seat selection
    if (this.tournament.fft?.seatPickActive) {
      this.advanceFftSeatPick(now);
    }

    // Phased Day 1 flight conclusion: when survivors drop to the advancing % after late reg closes,
    // record all surviving stacks & bounties and conclude the flight.
    if (this.tournament.phaseType === 'day1' && !this.winner && !this.isLateRegOpen(now)
      && !this.anyHandInProgress() && !this.anyHandPending() && this.anyHandDealt()) {
      const fieldSize = Math.max(Number(this.tournament.entrants) || 0, alive.length + this.finished.length);
      const advanceTarget = Math.max(1, Math.ceil(fieldSize * ((Number(this.tournament.day1AdvancePct) || 15) / 100)));
      if (alive.length > 0 && alive.length <= advanceTarget) {
        const qualifiers = alive.map((p) => ({
          id: p.id, nick: p.nick, stack: Number(p.stack) || 0, bounty: Number(p.bounty) || 0,
        }));
        this.ops.onDay1Conclude?.({
          tournamentId: this.id,
          phaseGroup: this.tournament.phaseGroup || '',
          qualifiers,
        });
        this.winner = { day1Complete: true, qualifiers };
        for (const f of this.flights) {
          const table = this.ops.table(f.id);
          if (table) { table.holdStart = true; table.tournament.winner = this.winner; }
        }
        this.closeEmptyFlights();
        return;
      }
    }

    // Time-Limited Survival cutoff
    // Taken only once every flight has finished its hand and its post-hand tick: a knockout still
    // waiting for that tick would lose the bounty it carries to a winner the cutoff removes.
    if (this.tournament.timeLimitEndsAt && !this.tournament.survivalResolved && now >= this.tournament.timeLimitEndsAt
      && !this.anyHandInProgress() && !this.anyHandPending() && !this.pendingBusts().length) {
      this.tournament.survivalResolved = true;
      const { eliminated, rolledBounties } = evaluateTimeLimitSurvival(alive, this.tournament.survivalTopN || paidPlaces || 1);
      if (rolledBounties > 0) {
        // The owner adds the money to the event's durable pool and answers with the new total,
        // so the lobby, a restored room and the payouts all use one figure.
        const poolBefore = Number(this.tournament.prizePool) || 0;
        const placesLeft = Math.max(1, alive.length - eliminated.length);
        const answer = this.ops.addToPrizePool?.(this, rolledBounties, { places: placesLeft });
        const durable = answer && typeof answer === 'object' ? answer.pool : answer;
        this.tournament.prizePool = Number.isFinite(durable) ? durable : poolBefore + rolledBounties;
        // What the pool really grew by (a guarantee can absorb part of it) belongs to the places
        // the survivors still play for. The owner says how much that was and between how many
        // places: a room restored from before the cutoff is built with the pool already raised
        // and would work out no growth.
        const grewBy = Number.isFinite(answer?.grewBy) ? answer.grewBy : Math.max(0, this.tournament.prizePool - poolBefore);
        const places = answer?.places > 0 ? answer.places : placesLeft;
        if (grewBy > 0) this.tournament.survivalRollover = { amount: grewBy, places };
      }
      // Rank eliminated players from smallest stack upward so larger eliminated stacks finish higher.
      // One field size for the whole cutoff: `finished` grows inside the loop, and a field
      // that grew with it moved to a bigger payout table and paid places outside the money.
      const cutoffField = alive.length + this.finished.length;
      for (const p of [...eliminated].reverse()) {
        const table = this.tableOf(p.id);
        if (table) {
          const seat = table.seatOf(p.id);
          if (seat?.player) {
            seat.player.stack = 0;
            this.recordBust({ id: p.id, nick: p.nick, tableId: table.cfg.id }, this.playersRemaining(), cutoffField);
            table.stand(p.id, { forfeit: true });
          }
        }
      }
      this.ops.onSurvivalCutoff?.(this, { eliminated, rolledBounties });
    }
  }

  /** Final-table size: the configured larger table, or the ordinary flight size when none is set. */
  finalSeats() {
    return this.finalTableSeats || this.seats;
  }

  /**
   * Field size at which a closed-registration event consolidates onto its final table: the
   * configured larger table, or the flight size for a featured final table of the same size.
   * Zero: the event has no final-table formation step and simply plays down.
   */
  finalFormationSeats() {
    return this.finalTableSeats || (this.tournament.featuredFinalTable ? this.seats : 0);
  }

  /** Shootout: advance all single-survivor table winners to the next round with reset stacks & blinds. */
  advanceShootoutRound() {
    if (this.tournament.mode !== 'SHOOTOUT' || this.flights.length < 2) return false;
    if (this.anyHandInProgress() || this.anyHandPending()) return false;
    const tables = this.flights.map((f) => this.ops.table(f.id)).filter(Boolean);
    if (!tables.length) return false;
    // Wait until EVERY table has at most 1 surviving player.
    if (tables.some((t) => t.occupiedSeats().filter((s) => s.player && s.player.stack > 0).length > 1)) return false;
    const winners = tables.flatMap((t) => t.occupiedSeats().filter((s) => s.player && s.player.stack > 0).map((s) => ({
      table: t,
      player: s.player,
    })));
    if (winners.length < 2) return false;
    if (winners.some(({ player }) => !isMovable(player, false))) return false;

    const resetStack = Number(this.tournament.startingStack) || 10_000;
    const before = { round: this.tournament.shootoutRound, level: this.tournament.level, levelStartedAt: this.tournament.levelStartedAt };
    this.tournament.shootoutRound = (Number(this.tournament.shootoutRound) || 1) + 1;
    this.tournament.level = 1;
    this.tournament.levelStartedAt = Date.now();

    const nextCount = Math.ceil(winners.length / this.seats);
    const baseIdx = Math.max(...this.flights.map((f) => f.index)) + 1;
    const newTables = [];
    for (let i = 0; i < nextCount; i += 1) {
      const nt = this.ensureFlight(baseIdx + i, { finalTable: nextCount === 1 });
      if (nt) { nt.holdStart = true; newTables.push(nt); }
    }
    if (!newTables.length) return false;

    // A winner who could not be seated keeps their table; closing it would delete their chips.
    const stranded = new Set();
    winners.forEach(({ table, player }, idx) => {
      const dst = newTables[idx % newTables.length];
      const carried = player.stack;
      player.stack = resetStack;
      if (this.movePlayer({ playerId: player.id, from: table.cfg.id, to: dst.cfg.id }, 'shootout_round')) return;
      player.stack = carried;
      stranded.add(table.cfg.id);
    });
    if (stranded.size) {
      // The round did not fully form: keep its number and blind level for the retry.
      this.tournament.shootoutRound = before.round;
      this.tournament.level = before.level;
      this.tournament.levelStartedAt = before.levelStartedAt;
    }
    for (const old of tables) {
      if (!stranded.has(old.cfg.id)) this.retireFlight(old.cfg.id);
    }
    const keptIds = new Set([...newTables.map((t) => t.cfg.id), ...stranded]);
    this.flights = this.flights.filter((f) => keptIds.has(f.id));
    if (newTables.length === 1 && !stranded.size) this.finalTable = true;
    for (const nt of newTables) {
      nt.setTournamentBlinds?.(1);
      nt.holdStart = false;
      nt.maybeStart?.();
      this.ops.broadcast(nt.cfg.id);
    }
    return true;
  }

  /** G20: Opt in/out of a generalized MTT final-table ICM deal. */
  toggleDealOptIn(playerId, optIn = true, now = Date.now()) {
    if (this.winner || this.flights.length !== 1 || this.isLateRegOpen(now)) {
      return { ok: false, error: 'Deals are only available at the final table after late registration closes' };
    }
    // A table-vote deal that is open or already made settles the pool by itself.
    if (this.deal) return { ok: false, error: 'Another deal is already in progress or agreed at this table' };
    // A deal fixes the awards, so the pool must be final first: no rebuy or add-on still to come.
    if (optIn && this.reloadsStillOpen(now)) return { ok: false, error: 'Deals open once the rebuy and add-on periods are over' };
    const alive = this.alivePlayers();
    const remainingPrizes = this.payouts().slice(0, alive.length).map((r) => r.amount || 0);
    const handBusy = this.anyHandInProgress() || this.anyHandPending();
    const res = toggleMttDealOptIn(this.mttDeal, { playerId, optIn, alivePlayers: alive, remainingPrizes, deferProposal: handBusy });
    if (!res.ok) return res;
    this.mttDeal = res.deal;
    this.stampDealVote(now);
    this.tournament.dealState = mttDealSnapshot(this.mttDeal, alive);
    for (const f of this.flights) this.ops.broadcast(f.id);
    return { ok: true, deal: this.tournament.dealState };
  }

  /** Give a newly opened proposal its answer deadline; clear it once the vote is over. */
  stampDealVote(now = Date.now()) {
    if (!this.mttDeal) return;
    if (this.mttDeal.phase !== 'proposing') this.mttDeal.voteEndsAt = null;
    else if (!Number.isFinite(this.mttDeal.voteEndsAt)) this.mttDeal.voteEndsAt = now + DEAL_VOTE_MS;
  }

  /** Lapse a proposal nobody finished answering, and let the table deal again. */
  expireDealVote(now = Date.now()) {
    const res = expireMttDeal(this.mttDeal, now);
    if (!res.changed) return false;
    this.mttDeal = res.deal;
    this.tournament.dealState = mttDealSnapshot(this.mttDeal, this.alivePlayers());
    for (const f of this.flights) this.ops.broadcast(f.id);
    return true;
  }

  /**
   * A deal proposal open at the final table holds dealing until it is answered, lapses or is
   * withdrawn. Every tournament that offers the deal is held, whichever break clock it uses:
   * older formats do not ask the room before each hand, so their tables check this through
   * roomPaused. An unanswered proposal lapses first, so a silent finalist cannot hold the table
   * for good.
   */
  mttDealHolds(now = Date.now()) {
    this.expireDealVote(now);
    this.voidDealOnFieldChange();
    const holds = this.mttDeal?.phase === 'proposing' || this.mttDeal?.phase === 'pending';
    // Remembered, so the sweep restarts the tables however the hold ends.
    if (holds) this.dealHeldTables = true;
    return holds;
  }

  /** Withdraw a proposal whose players are no longer the players left (a finalist left mid-vote). */
  voidDealOnFieldChange(alive = this.alivePlayers()) {
    const res = voidMttDealOnFieldChange(this.mttDeal, alive);
    if (!res.changed) return false;
    this.mttDeal = res.deal;
    this.tournament.dealState = mttDealSnapshot(this.mttDeal, alive);
    for (const f of this.flights) this.ops.broadcast(f.id);
    return true;
  }

  /** G20: Settle a deferred ICM deal once live hands and post-hand bust ticks have finished. */
  settlePendingDeal() {
    if (!this.mttDeal || this.mttDeal.phase !== 'pending') return false;
    if (this.anyHandInProgress() || this.anyHandPending()) return false;
    const alive = this.alivePlayers();
    const remainingPrizes = this.payouts().slice(0, alive.length).map((r) => r.amount || 0);
    const res = settlePendingMttDeal(this.mttDeal, { alivePlayers: alive, remainingPrizes });
    if (!res.changed) return false;
    this.mttDeal = res.deal;
    this.stampDealVote();
    this.tournament.dealState = mttDealSnapshot(this.mttDeal, alive);
    for (const f of this.flights) this.ops.broadcast(f.id);
    return true;
  }

  /** G20: Accept or decline an active MTT ICM deal proposal. */
  respondDeal(playerId, accept, now = Date.now()) {
    if (this.deal) return { ok: false, error: 'Another deal is already in progress or agreed at this table' };
    if (this.anyHandInProgress() || this.anyHandPending()) {
      return { ok: false, error: 'Wait for the current hand to finish before accepting a deal' };
    }
    const alive = this.alivePlayers();
    const res = respondMttDeal(this.mttDeal, { playerId, accept, alivePlayers: alive, now });
    if (!res.ok) return res;
    this.mttDeal = res.deal;
    this.stampDealVote(now);
    this.tournament.dealState = mttDealSnapshot(this.mttDeal, alive);
    if (res.accepted) this.tournament.dealMade = true;
    for (const f of this.flights) {
      const table = this.ops.table(f.id);
      if (table && this.mttDeal.phase !== 'proposing' && this.mttDeal.phase !== 'pending') table.maybeStart?.();
      this.ops.broadcast(f.id);
    }
    return { ok: true, accepted: !!res.accepted, declined: !!res.declined, deal: this.tournament.dealState };
  }

  /**
   * G22: Auto-resolve bot, away, disconnected, or timed-out turns in FFT seat selection. When the
   * last pick is resolved the table is started, unless the caller is that table asking whether
   * it may deal (`start: false`): started from inside its own deal it dealt two hands at once,
   * and the blinds and ante posted in the first were lost.
   */
  advanceFftSeatPick(now = Date.now(), { start = true } = {}) {
    const fft = this.tournament.fft;
    if (!fft?.seatPickActive) return false;
    const table = this.flights[0] ? this.ops.table(this.flights[0].id) : null;
    if (!table || !Array.isArray(fft.pickQueue)) {
      fft.seatPickActive = false;
      fft.pickDeadlineAt = null;
      return true;
    }
    let changed = false;
    fft.lockedSeats = Array.isArray(fft.lockedSeats) ? fft.lockedSeats : [];
    while (fft.pickQueue.length) {
      const head = fft.pickQueue[0];
      const seat = table.seatOf(head.id);
      const p = seat?.player;
      const expired = fft.pickDeadlineAt != null && now >= fft.pickDeadlineAt;
      if (!p || p.isBot || p.away || p.sittingOut || p.disconnected || expired) {
        if (seat && !fft.lockedSeats.includes(seat.index)) fft.lockedSeats.push(seat.index);
        fft.pickQueue.shift();
        fft.pickDeadlineAt = fft.pickQueue.length ? now + FFT_SEAT_PICK_SECONDS * 1000 : null;
        changed = true;
      } else {
        if (fft.pickDeadlineAt == null) fft.pickDeadlineAt = now + FFT_SEAT_PICK_SECONDS * 1000;
        break;
      }
    }
    if (!fft.pickQueue.length) {
      fft.seatPickActive = false;
      fft.pickDeadlineAt = null;
      if (start) table.maybeStart?.();
      changed = true;
    }
    if (changed) this.ops.broadcast(table.cfg.id);
    return changed;
  }

  /** G22: Featured Final Table seat selection pick. */
  pickFinalTableSeat(playerId, seatIndex, now = Date.now()) {
    const fft = this.tournament.fft;
    if (!fft?.seatPickActive || !fft.pickQueue?.length) return { ok: false, error: 'Seat selection is not active' };
    this.advanceFftSeatPick(now);
    if (!fft.seatPickActive || !fft.pickQueue.length) return { ok: false, error: 'Seat selection has completed' };
    if (fft.pickQueue[0]?.id !== playerId) return { ok: false, error: 'Not your turn to pick a seat' };
    const table = this.flights[0] ? this.ops.table(this.flights[0].id) : null;
    if (!table) return { ok: false, error: 'Final table not found' };
    const targetSeat = table.seats[seatIndex];
    fft.lockedSeats = Array.isArray(fft.lockedSeats) ? fft.lockedSeats : [];
    if (!targetSeat || (fft.lockedSeats.includes(seatIndex) && targetSeat.player?.id !== playerId)) {
      return { ok: false, error: 'Seat is unavailable' };
    }
    const curSeat = table.seatOf(playerId);
    if (curSeat && curSeat.index !== seatIndex) {
      const p = curSeat.player;
      const displaced = targetSeat.player && targetSeat.player.id !== playerId ? targetSeat.player : null;
      curSeat.player = displaced;
      if (displaced) displaced.seat = curSeat.index;
      p.seat = seatIndex;
      targetSeat.player = p;
    }
    if (!fft.lockedSeats.includes(seatIndex)) fft.lockedSeats.push(seatIndex);
    fft.pickQueue.shift();
    fft.pickDeadlineAt = fft.pickQueue.length ? now + FFT_SEAT_PICK_SECONDS * 1000 : null;
    this.advanceFftSeatPick(now);
    if (!fft.pickQueue.length) {
      fft.seatPickActive = false;
      fft.pickDeadlineAt = null;
      table.maybeStart?.();
    }
    this.ops.broadcast(table.cfg.id);
    return { ok: true, seatIndex, remaining: fft.pickQueue.length };
  }

  sweep() {
    // A finished room keeps pruning: once its results tables close it has no flights left, which
    // is what lets the scheduler retire it and bring a daily event back to registration.
    if (this.winner) { this.pruneClosedFlights(); return { moves: [], broken: [] }; }
    this.pruneClosedFlights();
    this.syncLifecycle();
    if (this.dealPaused) {
      if (this.deal.status === 'settling') this.settleDeal();
      else if (Date.now() >= this.deal.endsAt || !this.sameDealField()) this.changeDeal(null);
      return {moves:[],broken:[]};
    }
    if (this.flipping && !this.advanceFlip()) return {moves:[],broken:[]};
    if(this.battleCutoff())return {moves:[],broken:[]};
    this.checkWinner();
    if (this.winner) return { moves: [], broken: [] };
    this.settlePendingDeal();
    // However a proposal stopped holding the tables (answered, lapsed, request withdrawn, a
    // finalist left), they are restarted from here: a table of an older format is not polled for
    // its next hand, and the paths that end a hold do not all restart it themselves.
    if (this.dealHeldTables && !this.mttDealHolds()) {
      this.dealHeldTables = false;
      for (const f of this.flights) this.ops.table(f.id)?.maybeStart?.();
    }
    // Showdown winners still receive carried bounties in the post-hand tick; moving them even one
    // sweep earlier can separate the award from its seat, or let them bust elsewhere before a
    // ledger-carried bounty has reached their head. Only that flight is held (see
    // owesBountyTick): holding the whole room kept a large bounty field from ever balancing.
    if (this.tournament.mode === 'SHOOTOUT') {
      const advanced = this.advanceShootoutRound();
      return { moves: [], broken: [], shootoutAdvanced: advanced };
    }
    if (this.refreshBubble() && (!this.roundFinished() || this.pendingBusts().length)) return { moves: [], broken: [] };
    const final = this.formFinalTable();
    if (final) return { moves: [], broken: [], finalTable: true };
    if(this.needsGoFinal()){this.formGoFinal();return {moves:[],broken:[]};}
    const consolidated = this.consolidateTables();
    const moves = this.consolidationTarget() ? [] : this.balance();
    const broken = [...consolidated, ...this.breakShortTables()];
    return { moves, broken };
  }

  /** Consolidate a closed-registration field onto the configured final table. */
  formFinalTable() {
    const finalSeats = this.finalFormationSeats();
    if (this.finalTable || !finalSeats) return false;
    const closesAt = Number(this.tournament.registrationClosesAt);
    if (!closesAt || Date.now() < closesAt) return false;
    const tables = this.flights.map((flight) => this.ops.table(flight.id)).filter(Boolean);
    if (tables.some((table) => table.handInProgress() || table.nextHandAt > 0)) return false;
    const populated = tables.filter((table) => table.occupiedSeats().length > 0);
    if (!populated.length) return false;
    const players = populated.flatMap((table) => table.occupiedSeats().map((seat) => seat.player));
    if (players.length > finalSeats || players.some((p) => !isMovable(p, false))) return false;
    const freshFinal = !!this.tournament.flipGoFinal;
    const target = freshFinal
      ? this.ensureFlight(Math.max(...this.flights.map(f=>f.index)) + 1, { finalTable: true })
      : populated[0];
    if (!target) return false;
    if (target.cfg.seats < finalSeats) {
      target.cfg.seats = finalSeats;
      if (Array.isArray(target.seats)) {
        for (let i = target.seats.length; i < finalSeats; i += 1) target.seats.push({ index: i, player: null });
      }
    }
    target.holdStart = true;
    const seats = Array.from({length:target.cfg.seats},(_,i)=>i);
    if (freshFinal) {
      for (let i=seats.length-1;i>0;i--) {
        const j=randomInt(i+1);
        [seats[i],seats[j]]=[seats[j],seats[i]];
      }
    }
    for (const source of populated.filter((table) => table !== target)) {
      const occupants = source.occupiedSeats().map(({ player }) => ({ id: player.id, nick: player.nick }));
      for (const player of source.occupiedSeats().map((seat) => seat.player)) {
        if (!this.movePlayer({ playerId: player.id, from: source.cfg.id, to: target.cfg.id,
          targetSeat: freshFinal ? seats.pop() : null }, 'final')) {
          target.holdStart = false;
          return false;
        }
      }
      this.retireFlight(source.cfg.id, occupants);
    }
    for (const empty of tables.filter((table) => !populated.includes(table))) {
      this.retireFlight(empty.cfg.id);
    }
    this.flights = this.flights.filter(f => f.id === target.cfg.id);
    target.holdStart = false;
    this.finalTable = true;
    this.tournament.mysteryBattleStage = 'final';
    // G22: Featured Final Table activation (40–100 BB rollback, hand-based levels, seat pick, chess clock)
    if (this.tournament.featuredFinalTable) {
      const stacks = target.occupiedSeats().map((s) => s.player?.stack || 0);
      const structure = this.tournament.ggStructure
        ? ggBlindLevels(this.tournament.ggStructure, { startingStack: this.tournament.startingStack, levelMinutes: this.tournament.blindEvery })
        : null;
      let blindAdj = null;
      if (structure?.length) {
        blindAdj = computeFftBlindAdjustment(structure, this.tournament.level || 1, stacks);
        if (blindAdj.adjusted) {
          this.tournament.level = blindAdj.level;
          target.setTournamentBlinds?.(blindAdj.level);
        }
      }
      this.tournament.levelEveryHands = this.tournament.fftHandsPerLevel || 10;
      this.tournament.levelHandBase = target.handNo || 0;
      this.tournament.levelBase = Number(this.tournament.level) || 1;
      const seated = target.occupiedSeats().map((s) => s.player).filter(Boolean);
      const totalChips = seated.reduce((sum, p) => sum + (Number(p.stack) || 0), 0);
      // The clock is the same table part for everyone (average M) plus each finalist's own
      // unused time bank, here their Time Bank Cards.
      const clockWith = (remainingTimeBankMs) => computeFftChessClockMs({
        remainingTimeBankMs,
        totalChips,
        sb: target.sb,
        bb: target.bb,
        ante: target.ante,
        playersCount: seated.length,
        anteMode: target.anteMode || 'bb',
      });
      const chessClockMs = clockWith(0);
      for (const p of seated) p.chessClockMs = clockWith((Number(p.timeBankCards) || 0) * TB_CARD_SECONDS * 1000);
      const pickOrder = fftSeatSelectionOrder(seated.map((p) => ({ id: p.id, nick: p.nick, stack: p.stack, registeredAt: p.registeredAt })));
      this.tournament.fft = {
        active: true,
        blindAdjustment: blindAdj,
        levelEveryHands: this.tournament.levelEveryHands,
        chessClockMs,
        seatPickActive: !!this.tournament.fftSeatPickEnabled && seated.some((p) => !p.isBot && !p.away && !p.sittingOut && !p.disconnected),
        pickQueue: this.tournament.fftSeatPickEnabled ? pickOrder : [],
        pickDeadlineAt: this.tournament.fftSeatPickEnabled ? Date.now() + FFT_SEAT_PICK_SECONDS * 1000 : null,
      };
      if (this.tournament.fft.seatPickActive) this.advanceFftSeatPick(Date.now());
    }
    this.ops.onFinalTable?.(target);
    target.maybeStart?.();
    this.ops.broadcast(target.cfg.id);
    return true;
  }

  // Public Go final (field seated by flip-go-seating.js with goFieldSize). Events on the private
  // flipGoFinal engine consolidate through formFinalTable() instead, never through both.
  needsGoFinal() {
    return !this.tournament.flipGoFinal && !this.finalTable
      && this.tournament.goFieldSize>GO_FINAL_SEATS && !this.goFinalTable && this.alivePlayers().length<=GO_FINAL_SEATS;
  }

  formGoFinal() {
    const sources=this.flights.map(f=>this.ops.table(f.id)).filter(Boolean);
    if(!sources.length || sources.some(t=>t.handInProgress() || t.nextHandAt>0 ||
      t.occupiedSeats().some(s=>!isMovable(s.player,false) || s.player.stack<=0)))return;
    const final=this.ensureFlight(Math.max(...this.flights.map(f=>f.index))+1,true);
    final.holdStart=true;
    for(const source of sources){
      const occupants=source.occupiedSeats().map(({player})=>({id:player.id,nick:player.nick}));
      for(const player of occupants){
        if(!this.movePlayer({playerId:player.id,from:source.cfg.id,to:final.cfg.id},'final'))
          throw Error('Could not seat Go finalist');
      }
      this.retireFlight(source.cfg.id, occupants);
    }
    this.flights=this.flights.filter(f=>f.id===final.cfg.id);
    this.goFinalTable=true;this.seats=GO_FINAL_SEATS;
    this.ops.checkpoint?.();
    final.holdStart=false;final.maybeStart();this.ops.broadcast(final.cfg.id);
  }

  /**
   * The flight to break because the players still in fit at one table fewer,
   * or null. Busted seats waiting to be cleared do not count.
   */
  consolidationTarget() {
    const alive = this.alivePlayers();
    const field = this.flights.map((flight) => ({
      id: flight.id,
      players: alive.filter((p) => p.tableId === flight.id),
    }));
    return tableToConsolidate(field, this.seats);
  }

  /**
   * Break the shortest flight, between hands, while the field fits at fewer
   * tables, so the final table forms once `seats` players are left. A table
   * in a running hand, or with a bust still to clear, is retried next sweep.
   */
  consolidateTables() {
    const broken = [];
    for (let id = this.consolidationTarget(); id; id = this.consolidationTarget()) {
      if (this.ops.table(id)?.handInProgress() || !this.breakFlight(id)) break;
      broken.push(id);
    }
    return broken;
  }

  /** Drop flights whose table was closed by something other than the room. */
  pruneClosedFlights() {
    const before = this.flights.length;
    this.flights = this.flights.filter((flight) => this.ops.table(flight.id));
    return before - this.flights.length;
  }

  balance() {
    const moves = [];
    if (this.flights.length < 2) return moves;
    const snapshot = this.flightState();
    const { moves: plan } = balanceAll(snapshot, { canMove: (p) => p.movable });
    for (const move of plan) {
      const applied = this.movePlayer(move, 'balance');
      if (applied) moves.push(applied);
    }
    return moves;
  }

  breakShortTables() {
    const broken = [];
    const snapshot = this.flightState();
    const idle = snapshot.filter((flight) => {
      const table = this.ops.table(flight.id);
      return table && !table.handInProgress();
    });
    for (const id of tablesToBreak(idle)) {
      // A previous break in this loop may already have topped this table up.
      const source = this.ops.table(id);
      if (!source || source.occupiedSeats().length >= MIN_TABLE_SIZE) continue;
      if (this.breakFlight(id)) broken.push(id);
    }
    return broken;
  }

  /**
   * Move every player from one idle flight into the others. The table only
   * closes once every player found a seat, so chips can never vanish.
   */
  breakFlight(tableId) {
    const source = this.ops.table(tableId);
    if (!source || source.handInProgress() || this.owesBountyTick(source)) return false;
    const players = source.occupiedSeats().map((seat) => seat.player);
    if (!players.length) return this.closeFlight(tableId);
    // A busted seat is cleared on the table's next tick; break after that, never halfway.
    if (players.some((player) => !isMovable(player, false))) return false;
    const recipients = this.flights
      .filter((flight) => flight.id !== tableId)
      .map((flight) => this.ops.table(flight.id))
      .filter(Boolean);
    const free = recipients.reduce((sum, table) => sum + Math.max(0, table.cfg.seats - table.occupiedSeats().length), 0);
    if (free < players.length) return false; // keep the table alive rather than drop players
    for (const player of players) {
      const target = recipients
        .filter((table) => table.occupiedSeats().length < table.cfg.seats)
        .sort((a, b) => a.occupiedSeats().length - b.occupiedSeats().length)[0];
      if (!target) return false;
      if (!this.movePlayer({ playerId: player.id, from: tableId, to: target.cfg.id }, 'break')) return false;
    }
    // Tell anyone still watching (an unseated observer) before the table goes away.
    return this.closeFlight(tableId, players.map(({ id, nick }) => ({ id, nick })));
  }

  /** Move one player with their stack and connection flags intact. */
  movePlayer({ playerId, from, to, targetSeat = null }, reason) {
    const source = this.ops.table(from);
    const target = this.ops.table(to);
    if (!source || !target || source.cfg.id === target.cfg.id) return null;
    const seat = source.seatOf(playerId);
    if (!seat?.player) return null;
    const player = seat.player;
    const foldedMove=reason==='rush' && this.tournament.mysteryBattle && player.folded && player.stack>0;
    if (!foldedMove && !isMovable(player, source.handInProgress())) return null;
    if (target.occupiedSeats().length >= target.cfg.seats) return null;
    const profile = {
      id: player.id, nick: player.nick, avatar: player.avatar, isBot: !!player.isBot, scheduleBot: !!player.scheduleBot, bounty: player.bounty,
      pendingBounty: player.pendingBounty, reserveStacks: player.reserveStacks, rebuysUsed: player.rebuysUsed, addonTaken: player.addonTaken,
      chessClockMs: player.chessClockMs,
      // Chips bought during a hand and not yet on the stack: paid for, so they move with the player.
      pendingChips: player.pendingChips,
      registeredAt: player.registeredAt,
      timeBankCards: player.timeBankCards, timeBankHands: player.timeBankHands,
    };
    const stack = player.stack;
    // G15: For balance moves without an explicit target seat, place the player at the
    // free seat whose clockwise distance from the big blind best matches their source seat.
    let chosenSeat = targetSeat;
    if (chosenSeat == null && reason === 'balance' && Array.isArray(target.seats) && Number.isInteger(source.bbSeat) && source.bbSeat >= 0 && Number.isInteger(target.bbSeat) && target.bbSeat >= 0) {
      const srcSize = Math.max(1, source.seats.length);
      const dstSize = Math.max(1, target.seats.length);
      const srcDist = ((seat.index - source.bbSeat) % srcSize + srcSize) % srcSize;
      const freeSeats = target.seats.filter((s) => !s.player);
      if (freeSeats.length) {
        freeSeats.sort((a, b) => {
          const da = ((a.index - target.bbSeat) % dstSize + dstSize) % dstSize;
          const db = ((b.index - target.bbSeat) % dstSize + dstSize) % dstSize;
          return Math.abs(da - srcDist) - Math.abs(db - srcDist) || a.index - b.index;
        });
        chosenSeat = freeSeats[0].index;
      }
    }
    const flags = {
      disconnected: player.disconnected,
      disconnectedAt: player.disconnectedAt,
      sittingOut: player.sittingOut,
      sitOutNextHand: player.sitOutNextHand,
      away: player.away,
      awayChoice: player.awayChoice,
    };
    source.stand(player.id,{forfeit:foldedMove});
    const result = target.sit(profile, targetSeat ?? (chosenSeat ?? drawSeat(target, reason === 'balance' && source.bbSeat >= 0 && target.bbSeat >= 0
      ? (seat.index - source.bbSeat + this.seats) % this.seats : null)), stack);
    if (!result.ok) {
      // Put the player back where they came from; nothing changed.
      source.sit(profile, seat.index, stack);
      const back = source.seatOf(player.id)?.player;
      if (back) Object.assign(back, flags);
      return null;
    }
    const moved = target.seatOf(player.id)?.player;
    if (moved) Object.assign(moved, flags);
    target.maybeStart();
    this.ops.broadcast(from);
    this.ops.broadcast(to);
    if (!player.isBot) {
      this.ops.notifyPlayer(player.id, {
        type: 'table_move',
        tableId: to,
        from,
        reason,
        index: this.flightIndexOf(to),
        stack,
      });
    }
    return { playerId, from, to, reason, index: this.flightIndexOf(to) };
  }

  closeFlight(tableId, moved = []) {
    const table = this.ops.table(tableId);
    if (table?.humans().length) return false; // never strand a human on a closing table
    this.retireFlight(tableId, moved);
    this.flights = this.flights.filter((flight) => flight.id !== tableId);
    return true;
  }

  retireFlight(tableId, moved = []) {
    this.retiredFlights.add(tableId);
    this.ops.table(tableId)?.emit({ type: 'table_break', tableId, moved });
    this.ops.closeTable(tableId);
  }

  closeEmptyFlights() {
    for (const flight of [...this.flights]) {
      const table = this.ops.table(flight.id);
      if (table && !table.humans().length) this.closeFlight(flight.id);
    }
  }

  /** Tear down every flight. `force` is only for an already-settled event. */
  dispose({ force = false } = {}) {
    for (const flight of [...this.flights]) {
      const table = this.ops.table(flight.id);
      if (!force && table?.humans().length) continue;
      this.ops.closeTable(flight.id);
    }
    this.flights = [];
  }
}

function drawSeat(table, blindDistance = null, avoid = null) {
  const occupied = new Set(table.occupiedSeats().map(s => s.index));
  let free = table.offerableSeats?.() ?? Array.from({ length: table.cfg.seats }, (_, i) => i).filter(i => !occupied.has(i));
  if (avoid != null && free.some(i => i !== avoid)) free = free.filter(i => i !== avoid);
  if (blindDistance != null && free.length) {
    const distance = i => Math.abs((i - table.bbSeat + table.cfg.seats) % table.cfg.seats - blindDistance);
    const best = Math.min(...free.map(distance));
    free = free.filter(i => distance(i) === best);
  }
  return free.length ? free[randomInt(free.length)] : null;
}

/**
 * A player can change tables when they hold chips and are not in a running
 * hand. `inHand` alone is not enough: it describes the last hand dealt.
 */
/** Chips on the table, bought for the next hand, or held in a paid N-Stack reserve. */
function hasChipsBehind(player) {
  return Number(player.stack) > 0 || Number(player.pendingChips) > 0 || Number(player.reserveStacks) > 0;
}

function isMovable(player, handLive) {
  return Number(player.stack) > 0 && !(handLive && player.inHand);
}

/**
 * The blind level's start after a restore, shifted forward by the downtime (the
 * time since the snapshot was saved). Snapshots without a save time keep their
 * absolute clock.
 */
function resumedLevelStart(tournament, snapshot, now) {
  const startedAt = Number(snapshot.levelStartedAt);
  if (!startedAt) return now;
  return resumeLevelStart(tournament, startedAt, Number(snapshot.savedAt), now);
}

/**
 * Order simultaneous busts from the lowest finish to the highest: a smaller
 * starting stack finishes lower; on equal stacks, the seat farther clockwise
 * from the button finishes lower (the first seat after the button ranks
 * highest). Ties across flights fall back to flight index, then player id, so
 * the order is always deterministic.
 */
export function compareBustOrder(a, b) {
  if (a.startStack !== b.startStack) return a.startStack - b.startStack;
  if (a.seatOrder !== b.seatOrder) return b.seatOrder - a.seatOrder;
  if (a.flightIndex !== b.flightIndex) return b.flightIndex - a.flightIndex;
  return String(b.id).localeCompare(String(a.id));
}
