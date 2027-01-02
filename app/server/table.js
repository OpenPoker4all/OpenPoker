import { goPayoutStatus } from './flip-go-payout-status.js';
import { buildPots, collectedPots, oddChipOrder } from './pots.js';
import { STRADDLE_ASK_MS, straddleCandidates } from './straddle.js';
import { MAX_RUNS, RUN_ASK_MS, agreedRuns, availableRuns, deckSeatLimit, boardsFor, splitAmount } from './runItMulti.js';
import { SIT_OUT_KICK_MS, dealMeInMin } from './sitOut.js';
import { badBeatPayout } from './badBeat.js';
import { activeReservations, reserve, withoutPlayer } from './seatReserve.js';
import { RESERVATION_KINDS, applyBigBlindSitOuts } from './reservations.js';
import { TB_CARD_SECONDS, TB_START_CARDS, canSpendCard, refillAfterHand } from './timeBankCards.js';
import {
  makeDeck, shuffle, cardStr, bestHoldem, bestOmaha, compareScores, estimateEquity, allInEquity,
} from './poker.js';
import { decideBotMove, moveNote, withNote } from './bot-brain.js';
import { showdownLessons, spotKey } from './bot-learning.js';
import { randomInt } from 'node:crypto';
import { FOLD_WIN_BOT_MS, FOLD_WIN_MS, SHOWDOWN_CLEAR_MS, runPresentationMs } from './handPacing.js';
import { mysteryBountyAmounts, payoutFor, payoutTable, ticketFor } from './tournament.js';
import { organizerSpinOutcome } from './organizer-spin-prizes.js';
import { SPIN_SEATS, SPIN_TICKET_TOTAL, isSpinStake, spinBlindLevel, spinOutcome } from './spin.js';
import { publicSpinProduct, spinProductOutcome } from './spin-products.js';
import { ACTION_SECONDS, isRushGame, parseActionSeconds } from './validate.js';
import { breakState, syncBlindClock, levelDeadline, levelTiming } from './tournament-clock.js';
import { clampTournamentLevel, tournamentLevelBlinds } from './tournament-blinds.js';
import { integerBounty, progressivePayout } from './progressive-bounty.js';
import { hasWholeChips } from './chip-units.js';
import { isFlipTournament, isFlipOpeningHand } from './flip.js';
import { BIG_MYSTERY_ENVELOPE_MULTIPLE, drawMysteryEnvelope, isBigMysteryEnvelope, mysteryPoolSummary, oceanKoSettle, returnMysteryEnvelope, takeMysteryEnvelope } from './gg-tournament-rules.js';

const BOT_NAMES = [
  'SpewySally', 'NitWizard', 'CallStation', 'RiverRat', 'TiltLord', 'GTOBOT', 'BluffKing',
  'PaperHands', 'ChipMuncher', 'DoubleBarrel', 'SnowLeopard', 'PocketRockets', 'FishInWater',
  'LAGMaster', 'TightTony', 'CheckRaiseU', 'AllInAnna', 'SlowplaySam', 'AggroPanda', 'TheDealer',
  'SpinKing', 'OmahaOwl', 'SharkBait', 'LuckyLuke', 'MrsRiver', 'PumpFake', 'ColdDeckCarl',
];

// One timeout folds the hand and sits the player out, so an absent player is not dealt in again
// until they press "I'm back".
const MAX_MISSED_TURNS = 1;
// A cash-table player who busts gets this long to reload before the next deal.
const REBUY_WINDOW_MS = 30_000;
const BETTING_STREETS = Object.freeze(['preflop', 'flop', 'turn', 'river']);
/** Featured final table: the longest one turn may last before the flop, whatever is left on the clock. */
export const CHESS_PREFLOP_MAX_MS = 30_000;
const OMAHA_EQUITY_ITERATIONS = 60;

let handSeq = Date.now() % 100000;

export function botName(seed) {
  return BOT_NAMES[seed % BOT_NAMES.length];
}

export class PokerTable {
  constructor(cfg, hooks = {}) {
    if (cfg.seats > deckSeatLimit(cfg.game)) cfg = { ...cfg, seats: deckSeatLimit(cfg.game) };
    this.cfg = cfg;
    this.hooks = hooks;
    this.seats = Array.from({ length: cfg.seats }, (_, i) => ({
      index: i,
      player: null,
    }));
    this.button = -1;
    // Seats that posted the blinds this hand (SB/BB markers); -1 before the first deal.
    this.sbSeat = -1;
    this.bbSeat = -1;
    this.handNo = 0;
    this.turnNo = 0;
    this.street = 'idle'; // idle | preflop | flop | turn | river | showdown | ended
    this.board = [];
    this.deck = [];
    this.pot = 0;
    this.currentBet = 0;
    this.minRaise = cfg.bb;
    this.betLevels = []; // this street's bet levels: { to, minRaise, by, full }
    this.actor = null;
    this.actionEndsAt = 0;
    this.timeBankUsed = new Set();
    this.chessClockTurn = null;
    this.botActAt = 0;
    this.nextHandAt = 0;
    this.handClearAt = 0;
    this.rebuyHoldUntil = 0;
    this.streetStartedAt = 0;
    this.lastAggressor = null;
    this.history = [];
    this.log = [];
    this.result = null;
    this.allInEquity = null;
    this.handId = null;
    this.actionTimeMs = (parseActionSeconds(cfg.action_seconds) || ACTION_SECONDS.default) * 1000;
    this.handStartStack = {};
    this.listeners = new Set();
    this.lastAction = null;
    this.paused = false;
    this.runRound = null;
    this.tableName = cfg.name;
    this.game = cfg.game;
    this.sb = cfg.sb;
    this.bb = cfg.bb;
    this.ante = cfg.ante || 0;
    this.shortDeck = cfg.game === 'shortdeck';
    this.bomb = !!cfg.bomb_pot;
    if (this.bomb && !this.ante) this.ante = this.bb;
    this.showdownDelay = SHOWDOWN_CLEAR_MS;
    this.botSpeed = Number(cfg.botSpeed || 900);
    this.botIterations = Number(cfg.botIterations || 0);
    this.aof = cfg.game === 'aof';
    this.rush = isRushGame(cfg.game);
    this.straddle = !!cfg.straddle;
    this.straddleRound = null;
    this.pendingDeal = null;
    this.spin = cfg.game === 'spingold';
    this.spinProduct = publicSpinProduct(cfg);
    this.spinStartingChips = null;
    this.spinDrawTicket = null;
    if (this.spinProduct?.actionSeconds) this.actionTimeMs = this.spinProduct.actionSeconds * 1000;
    this.spinMultiplier = null;
    this.spinPrize = 0;
    this.spinPayouts = null;
    this.spinWinner = null;
    // Ticket source for the verified outcome table (server/spin.js); tests inject a fixed one.
    this.mysteryTier = randomInt;
    this.spinTicket = () => randomInt(SPIN_TICKET_TOTAL);
    // Spin blind clock (P0 slice S1c): started at the draw, read before each deal; tests inject it.
    this.spinClock = () => Date.now();
    this.spinStartedAt = 0;
    this.spinCompletedHands = 0;
    this.spinLevel = 0;
    this.tournament = cfg.tournament || null;
    this.levelStartedAt = this.tournament ? Date.now() : 0;
    if (this.tournament) {
      // Every flight of a multi-table event shares one tournament descriptor,
      // so blinds and the level clock stay in step across tables.
      this.tournament.level = clampTournamentLevel(this.tournament.level,this.tournament);
      this.tournament.baseSb = Number(this.tournament.baseSb) || Number(cfg.sb);
      this.tournament.baseBb = Number(this.tournament.baseBb) || Number(cfg.bb);
      // The first flight records the base ante; antes then rise with the blinds.
      this.tournament.baseAnte = Number(this.tournament.baseAnte ?? cfg.ante) || 0;
      this.tournament.levelStartedAt = Number(this.tournament.levelStartedAt) || this.levelStartedAt;
      this.appliedLevel = this.tournament.level;
      this.setTournamentBlinds(this.tournament.level);
      this.levelStartedAt = this.tournament.levelStartedAt;
    }
    this.elimination = this.spin || !!this.tournament;
    this.bountyPots = [];
    this.bountyAwards = new Map();
    // Knockouts a restored room saved before their post-hand tick: busted player -> { winners }
    // (player ids, in pot order), with `amounts` and `stake` where the event's own ledger settles them.
    this.restoredKnockouts = null;
    this.flip = isFlipTournament(this.tournament);
    this.flipout = this.tournament?.mode === 'FLIPOUT';
    if (this.tournament?.aofTournament) this.aof = true;
    this.anteMode = this.tournament?.anteMode || 'all';
    this.bounty = integerBounty(this.tournament?.bounty);
    this.progressiveBounty = this.tournament?.progressiveBounty === true || this.tournament?.bountyVariant === 'ocean_ko';
    this.bountyVariant = this.tournament?.bountyVariant || 'standard';
    this.mystery = this.tournament?.mode === 'MYSTERY';
    this.satellite = this.tournament?.mode === 'SATELLITE';
    this.rakePercent = cfg.rakePercent ?? 5;
    this.rakeCap = Number(cfg.rakeCap) > 0 ? Number(cfg.rakeCap) : 300;
    this.rake = 0;
    this.finished = [];
    this.omahaHole = cfg.game === 'omaha5' ? 5 : cfg.game === 'omaha6' ? 6 : 4;
    // `rushplo` is Fast Fold PLO: four-card pot-limit Omaha with the Rush quick fold.
    this.omaha = ['omaha', 'omaha5', 'omaha6', 'rushplo'].includes(cfg.game);
    this.potLimit = this.omaha;
    this.holeCount = this.omaha ? this.omahaHole : 2;
    // Chips committed by players who left mid-hand; they stay in the pot as dead money.
    this.ghosts = [];
    this.messageSeq = 0;
    this.tableEpoch = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.tableVersion = 0;
    // Wait-list seat holds: seat index -> the user id the seat is held for (set by index.js).
    this.holds = new Map();
    // Take-seat reservations: seat index -> { playerId, until } (seatReserve.js).
    this.reservations = new Map();
  }

  /* ------------------------------ seating ------------------------------ */

  occupiedSeats() {
    return this.seats.filter((s) => s.player);
  }

  activePlayers() {
    return this.seats.filter((s) => s.player && !s.player.folded && s.player.inHand);
  }

  seatOf(playerId) {
    return this.seats.find((s) => s.player && s.player.id === playerId);
  }

  /** Replace the wait-list holds with `holds` (a Map or [[seatIndex, userId], …]). */
  setHolds(holds) {
    this.holds = new Map(holds);
  }

  /** True when the seat is held (wait list or take-seat reservation) for someone other than `playerId`. */
  isHeldFor(seatIndex, playerId) {
    const holder = this.holds.get(seatIndex);
    if (holder != null && holder !== playerId) return true;
    const r = this.reservations.get(seatIndex);
    return !!r && r.playerId !== playerId && r.until > Date.now();
  }

  /** Native Take Seat: hold an empty seat while the player picks a buy-in. */
  reserveSeat(seatIndex, playerId, now = Date.now()) {
    const seat = this.seats[seatIndex];
    if (!seat) return { ok: false, error: 'no such seat' };
    if (this.seatOf(playerId)) return { ok: false, error: 'already seated' };
    if (this.holds.has(seatIndex) && this.holds.get(seatIndex) !== playerId) return { ok: false, error: 'seat held' };
    const res = reserve(this.reservations, { seat: seatIndex, playerId, now, seatEmpty: !seat.player });
    if (!res.ok) return res;
    this.reservations = res.reservations;
    return { ok: true, seat: seatIndex, until: res.until };
  }

  cancelReservation(playerId) {
    this.reservations = withoutPlayer(this.reservations, playerId);
  }

  /** Drops lapsed reservations; returns how many seats that freed. */
  expireReservations(now = Date.now()) {
    const before = this.reservations.size;
    this.reservations = activeReservations(this.reservations, now);
    return before - this.reservations.size;
  }

  /** Empty seats free to offer to the wait list: no wait-list hold, no live reservation. */
  offerableSeats(now = Date.now()) {
    return this.seats
      .filter((s) => !s.player && !this.holds.has(s.index) && !((this.reservations.get(s.index)?.until || 0) > now))
      .map((s) => s.index);
  }

  /** Empty seat `playerId` may take (random for tournaments with randomSeat enabled, else first free). */
  freeSeatFor(playerId) {
    const free = this.seats.filter((s) => !s.player && !this.isHeldFor(s.index, playerId));
    if (!free.length) return null;
    if (this.tournament?.randomSeat && free.length > 1) {
      return free[randomInt(free.length)];
    }
    return free[0];
  }

  sit(player, seatIndex = null, buyin = null, sessionId = null) {
    if (this.cfg.chip_economy && player.isBot) return { ok: false, error: 'Organizer chip games do not allow bots' };
    if (this.seatOf(player.id)) return { ok: false, error: 'already seated' };
    const seat = seatIndex != null ? this.seats[seatIndex] : this.freeSeatFor(player.id);
    if (!seat) return { ok: false, error: 'table full' };
    if (seat.player) return { ok: false, error: 'seat taken' };
    if (this.isHeldFor(seat.index, player.id)) return { ok: false, error: 'seat held' };
    const stack = buyin ?? Math.min(this.cfg.max_buyin, Math.max(this.cfg.min_buyin, this.cfg.bb * 100));
    this.reservations = withoutPlayer(this.reservations, player.id);
    seat.player = {
      id: player.id,
      nick: player.nick,
      avatar: player.avatar || '',
      country: /^[A-Za-z]{2}$/.test(String(player.country || '')) ? String(player.country).toUpperCase() : '',
      stack,
      isBot: !!player.isBot,
      scheduleBot: !!player.scheduleBot,
      sittingOut: false,
      disconnected: false,
      inHand: false,
      folded: true,
      allIn: false,
      bet: 0,
      totalBet: 0,
      cards: [],
      acted: false,
      reveal: false,
      lastAction: null,
      winAmount: 0,
      seat: seat.index,
      timeBank: 30,
      // Automatic moves (Rush, tournament balancing) carry the balance; a fresh seat starts full.
      timeBankCards: Number.isInteger(player.timeBankCards) ? player.timeBankCards : TB_START_CARDS,
      timeBankHands: Number.isInteger(player.timeBankHands) ? player.timeBankHands : 0,
      // Featured final table only: what is left of this finalist's chess clock.
      ...(Number.isFinite(player.chessClockMs) ? { chessClockMs: Math.max(0, player.chessClockMs) } : {}),
      // PKO bounty starts at the event's integer bounty. It is table state so a
      // winner's carried half follows them through subsequent knockouts.
      bounty: this.progressiveBounty ? integerBounty(player.bounty, this.bounty) : undefined,
      pendingBounty: Number.isInteger(player.pendingBounty) ? player.pendingBounty : 0,
      reserveStacks: Number.isInteger(player.reserveStacks)
        ? player.reserveStacks
        : Math.max(0, (Number(this.tournament?.nStacks) || 1) - 1),
      pendingChips: Number.isInteger(player.pendingChips) ? player.pendingChips : 0,
      rebuysUsed: Number.isInteger(player.rebuysUsed) ? player.rebuysUsed : 0,
      addonTaken: !!player.addonTaken,
      registeredAt: Number(player.registeredAt) || Date.now(),
      joinedAt: Date.now(),
      handsPlayed: 0,
      won: 0,
      autoMuck: true,
      // Chosen before sitting (Table options), so a newcomer can wait for the big blind from hand one.
      waitForBlinds: player.waitForBlinds === true,
      runItAsk: true,
      runPref: null,
      sitOutNextHand: false,
      leaveAfterHand: false,
      sitOutNextBigBlind: false,
      sitOutAll: false,
      insurance: player.insurance === true,
      insurancePremium: player.insurance === true ? player.insurancePremium : 0,
      sessionId,
      postedBlinds: 0,
      // Joining a running cash table owes a big blind (posted on the next deal, or waited for with
      // Wait for BB): no free hand. Automatic moves (Rush, balancing) and the first hand owe nothing.
      missedBlinds: this.handNo > 0 && this.owesSitInBlind() && !player.rushTransfer && !player.isBot,
    };
    this.emit({ type: 'sit', seat: seat.index, nick: player.nick });
    this.maybeStart();
    return { ok: true, seat: seat.index };
  }

  handInProgress() {
    return this.street !== 'idle' && this.street !== 'ended';
  }

  /**
   * The table closes before its hand is over: nobody won, so everyone gets back what they put in, as a
   * tournament hand does at a restart. Seated players return to their stack at the deal. Returns what is
   * owed to people who left during the hand, whose seat is already cashed out.
   */
  voidHand() {
    if (!this.handInProgress()) return [];
    const owed = this.ghosts.filter((g) => !g.isBot).map((g) => ({ id: g.id, sessionId: g.sessionId,
      amount: g.totalBet + (this.deadAnte?.id === g.id ? this.deadAnte.amount : 0) })).filter((g) => g.amount > 0);
    for (const { player: p } of this.seats) {
      if (!p?.inHand) continue;
      p.stack = this.handStartStack[p.id] ?? p.stack;
      Object.assign(p, { inHand: false, folded: true, allIn: false, bet: 0, totalBet: 0 });
    }
    Object.assign(this, { street: 'idle', actor: null, pot: 0, deadAntePot: 0, ghosts: [], runRound: null, straddleRound: null, flipBurn: null });
    return owed;
  }

  /**
   * opts.forfeit (Rush fast-fold departure of a player who already folded): every chip they
   * bet stays in the pot, as for any fold, and the hand history still records their hand.
   */
  stand(playerId, { forfeit = false } = {}) {
    const seat = this.seatOf(playerId);
    if (!seat) return { ok: false };
    const p = seat.player;
    const wasLive = this.handInProgress() && p.inHand;
    const wasActor = this.actor === p.id;
    if (wasLive) {
      const isForfeit = forfeit && p.folded;
      if (!p.folded) {
        p.folded = true;
        this.log.push({ nick: p.nick, action: 'fold', street: this.street });
      }
      // Leaving folds: every chip the leaver bet stays in the pot as dead money (settlement keeps
      // a departed seat's unmatched layer in the top pot), but nobody has to answer that bet.
      if (!isForfeit) this.retireLeaverBet(p);
      // Keep the departed player's matched chips in the pot instead of losing them with the seat.
      this.ghosts.push({
        id: p.id, nick: p.nick, bet: p.bet, totalBet: p.totalBet, isBot: !!p.isBot, sessionId: p.sessionId,
        // The part of the bet still to be answered: a retired bet stands only up to the new price.
        standing: Math.min(p.bet, this.currentBet),
        history: { seat: seat.index, stack: p.stack, cards: [...p.cards] },
      });
    }
    seat.player = null;
    this.emit({ type: 'stand', seat: seat.index });
    if (wasLive && this.flipBurn && this.activePlayers().length >= 2) {
      if (this.activePlayers().every(s => s.player.flipBurnIndex != null)) this.finishFlipBurn();
      return { ok: true, stack: p.stack };
    }
    if (wasLive && this.runRound && this.leaveRunRound(p.id)) return { ok: true, stack: p.stack };
    if (this.straddleRound) {
      this.straddleRound.asked.delete(p.id);
      if (!this.straddleRound.asked.size) this.closeStraddleRound();
      return { ok: true, stack: p.stack };
    }
    if (wasLive) {
      if (wasActor) this.actor = null;
      this.progress(seat.index, { keepActor: !wasActor });
    }
    return { ok: true, stack: p.stack };
  }

  /** Seat up to `count` bots; `names` (optional) gives their nicknames in order. */
  fillBots(count, names = [], startSeat = 0) {
    // Target-stack tickets are backed by registered stacks, including sponsored
    // scheduler entrants. A room join or socket reconnect must not mint more.
    if (this.tournament?.targetStack || this.cfg.chip_economy || (this.spin && this.cfg.private)) return 0;
    // Seat everyone first so the opening hand is dealt to the whole table, not just the first two.
    this.holdStart = true;
    let added = 0;
    for (let offset = 0; offset < this.seats.length && added < count; offset++) {
      const i = (startSeat + offset) % this.seats.length;
      const s = this.seats[i];
      // A seat held for a wait-listed player is never given to a bot.
      if (!s.player && !this.holds.has(i) && !this.reservations.has(i)) {
        this.sit({
          id: `bot-${this.cfg.id}-${i}-${handSeq++}`,
          nick: names[added] || botName(handSeq + i * 3),
          isBot: true,
        }, i);
        added++;
      }
    }
    this.holdStart = false;
    this.maybeStart();
    return added;
  }

  humans() {
    return this.occupiedSeats().filter((s) => s.player && !s.player.isBot).map((s) => s.player);
  }

  /* ------------------------------ hand flow ------------------------------ */

  maybeStart() {
    if (this.holdStart || (this.canClearBusts && this.nextHandAt)) return;
    if (this.street !== 'idle' && this.street !== 'ended') return;
    if (this.nextHandAt && Date.now() < this.nextHandAt) return;
    this.prepareDeal();
    this.releaseWaitersIfShort();
    if (this.readySeats().length >= 2) this.startHand();
  }

  /**
   * Waiting for the big blind needs a game to wait in. When the waiters are all that keeps the
   * table from dealing, they stop waiting and post like any returning player.
   */
  releaseWaitersIfShort() {
    const waiters = this.occupiedSeats().filter((s) => this.waitsForBigBlind(s.player));
    if (!waiters.length) return;
    const ready = this.readySeats();
    if (ready.length >= 2 && (!this.cfg.requireHuman || ready.some(s => !s.player.isBot))) return;
    if (ready.length + waiters.length < 2) return;
    for (const s of waiters) s.player.waitForBlinds = false;
  }

  /** Between hands, before who is dealt in is decided: pending top-ups and stack trims land. */
  prepareDeal() {
    if (!this.hooks.beforeDeal) return;
    try { this.hooks.beforeDeal(this); } catch (e) {
      if (this.cfg.chip_economy) { this.financialError = 'Chip reconciliation required'; throw e; }
      console.error('before deal hook', e);
    }
  }

  // Elimination formats deal sitting-out players in (they auto-fold) so nobody can stall a tournament.
  isDealtIn(player) {
    if (this.waitsForBigBlind(player)) return false;
    return player.stack > 0 && (this.elimination || !player.sittingOut);
  }

  /** WaitForBlinds: a returning cash player who owes a blind waits for the big blind instead. */
  waitsForBigBlind(player) {
    return !!(player && player.waitForBlinds && player.missedBlinds && !player.sittingOut && player.stack > 0 && this.owesSitInBlind());
  }

  setWaitForBlinds(userId, value) {
    const seat = this.seatOf(userId);
    if (!seat?.player) return { ok: false, error: 'Take a seat first' };
    seat.player.waitForBlinds = !!value;
    if (!value) this.maybeStart(); // Post now: an idle table can deal again
    return { ok: true };
  }

  /** Deal a waiting player in when the big blind reaches their seat (no extra post). */
  promoteWaitingBigBlind() {
    const waiting = (s) => this.waitsForBigBlind(s.player);
    if (!this.seats.some(waiting)) return;
    const ring = [];
    for (let i = 1; i <= this.seats.length; i++) {
      const s = this.seats[(this.button + i) % this.seats.length];
      if ((s.player && s.player.inHand) || waiting(s)) ring.push(s);
    }
    // A waiter who has sat through a full orbit without the big blind reaching them (e.g. two
    // waiters on alternating seats) comes back and posts like any returning player.
    for (const s of this.seats) {
      if (!waiting(s)) continue;
      s.player.waitedHands = (s.player.waitedHands || 0) + 1;
      if (s.player.waitedHands > this.seats.length) {
        s.player.waitForBlinds = false;
        s.player.waitedHands = 0;
        s.player.inHand = true;
        s.player.folded = false;
      }
    }
    if (ring.length < 3 || waiting(ring[0]) || !waiting(ring[1])) return;
    const p = ring[1].player;
    p.inHand = true;
    p.folded = false;
    p.missedBlinds = false;
    p.waitedHands = 0;
  }

  readySeats() {
    return this.occupiedSeats().filter((s) => this.isDealtIn(s.player));
  }

  /** Jackpot SNG runs only at an observed play-money stake (5,000 / 10,000, fixed buy-in). */
  spinStakeValid() {
    return this.spin && (!!this.spinProduct || isSpinStake(Number(this.cfg.min_buyin), Number(this.cfg.max_buyin)));
  }

  /** A Spin has started once its prize is drawn; nobody may join it after that. */
  spinStarted() {
    return this.spin && !!this.spinPayouts;
  }

  /** Commit the paid pool or draw the Play Money prize before the first hand. */
  drawSpin() {
    const outcome = this.pendingSpinOutcome || (this.spinProduct
      ? spinProductOutcome(this.spinProduct, this.spinDrawTicket ??= this.spinTicket())
      : this.hooks.spinOutcome?.(this) || spinOutcome(Number(this.cfg.min_buyin), this.spinTicket()));
    if (this.spinProduct && (this.handNo !== 0 || this.occupiedSeats().length !== SPIN_SEATS)) {
      throw new Error('Native Spin stack assignment requires three waiting entrants');
    }
    this.pendingSpinOutcome = outcome;
    try { this.hooks.beforeSpinDraw?.(this, outcome); }
    catch (error) { if (this.cfg.chip_economy) this.financialError = 'Spin funding reconciliation required'; throw error; }
    this.hooks.onSpinInsurance?.(this, outcome);
    if (this.spinProduct) {
      this.spinStartingChips = outcome.startingChips;
      for (const seat of this.occupiedSeats()) seat.player.stack = outcome.startingChips;
    }
    this.pendingSpinOutcome = null;
    this.spinOutcome = outcome;
    this.spinMultiplier = outcome.multiplier;
    this.spinPrize = outcome.prizePool;
    this.spinPayouts = Object.freeze([...outcome.prizes]);
    this.spinStartedAt = this.spinClock();
    this.spinCompletedHands = 0;
    this.spinLevel = 0;
    this.emit({ type: 'spin_drawn', ...(outcome.payoutModel ? { payoutModel: outcome.payoutModel } : {}), multiplier: this.spinMultiplier, prize: this.spinPrize, payouts: this.spinPayouts });
  }

  /**
   * Rank a player out of a Spin and pay that place once. The ledger hook keys the payout on the
   * seat's session, so a later cash-out of the same session cannot pay again.
   */
  recordSpinFinish(player, place) {
    if (!this.spinPayouts || this.finished.some((f) => f.id === player.id)) return null;
    const entry = { nick: player.nick, id: player.id, place, payout: this.spinPayouts[place - 1] || 0 };
    try {
      if (this.hooks.onSpinPayout) this.hooks.onSpinPayout(this, { ...entry, sessionId: player.sessionId || null, isBot: !!player.isBot });
    } catch (e) { if (this.cfg.chip_economy) { this.financialError = 'Spin payout reconciliation required'; throw e; } console.error('spin payout hook', e); }
    this.finished.push(entry);
    this.emit({ type: 'spin_payout', ...entry });
    return entry;
  }

  /** Leaving a running Spin takes the lowest open place; the chips leave with the seat. */
  leaveSpin(playerId) {
    const seat = this.seatOf(playerId);
    if (seat?.player && this.spinStarted() && !this.spinWinner && seat.player.stack > 0) {
      const alive = this.occupiedSeats().filter((s) => s.player.stack > 0).length;
      this.recordSpinFinish(seat.player, alive);
    }
    const res = this.stand(playerId);
    const alive = this.occupiedSeats().filter((s) => s.player.stack > 0);
    // Between hands nothing else will settle the Spin, so crown the last player now.
    if (this.spinStarted() && !this.spinWinner && alive.length === 1 && !this.handInProgress() && !this.nextHandAt) {
      this.awardSpinWinner();
    }
    return res;
  }

  /** A finished or human-less Spin goes back to a fresh, undrawn table between hands. */
  resetSpinIfIdle() {
    if (this.spinProduct && this.spinDrawTicket != null && !this.spinStarted() && !this.occupiedSeats().length) {
      this.spinDrawTicket = null;
      this.pendingSpinOutcome = null;
      return true;
    }
    if (!this.spinStarted() || this.handInProgress()) return false;
    if (!this.spinWinner && this.humans().length) return false;
    for (const seat of this.seats) seat.player = null;
    Object.assign(this, {
      handNo: 0, spinOutcome: null, spinMultiplier: null, spinPrize: 0, spinPayouts: null, spinWinner: null, finished: [],
      spinStartedAt: 0, spinCompletedHands: 0, spinLevel: 0, spinStartingChips: null, spinDrawTicket: null,
      sb: this.cfg.sb, bb: this.cfg.bb, minRaise: this.cfg.bb, street: 'idle', nextHandAt: 0,
    });
    return true;
  }

  /**
   * Set the verified Spin blind level before a deal: minute steps for the 2x-5x rows, completed
   * hand steps for 10x and up, capped at the last level (server/spin.js spinBlindLevel).
   */
  applySpinBlinds() {
    // startHand only runs between hands, so every hand dealt since the draw has completed.
    this.spinCompletedHands = this.handNo;
    const { level, smallBlind, bigBlind } = spinBlindLevel(this.spinOutcome?.payoutModel === 'pooled' ? 3 : this.spinMultiplier, {
      startedAt: this.spinStartedAt, now: this.spinClock(), completedHands: this.spinCompletedHands,
    });
    const raised = this.spinLevel > 0 && level !== this.spinLevel;
    Object.assign(this, { spinLevel: level, sb: smallBlind, bb: bigBlind, minRaise: bigBlind });
    if (raised) this.emit({ type: 'blinds_up', sb: this.sb, bb: this.bb, level });
  }

  awardSpinWinner() {
    if (this.spinWinner || !this.spinPayouts) return;
    const w = this.occupiedSeats().find((s) => s.player && s.player.stack > 0);
    if (!w || !w.player) return;
    const first = this.recordSpinFinish(w.player, 1);
    if (this.hooks.onMint) this.hooks.onMint(this, 'spin', this.spinPrize);
    this.spinWinner = { nick: w.player.nick, id: w.player.id, prize: first ? first.payout : 0 };
    this.emit({ type: 'spin_win', ...this.spinWinner, ...(this.spinOutcome?.payoutModel ? { payoutModel: this.spinOutcome.payoutModel } : {}), multiplier: this.spinMultiplier });
    this.street = 'ended';
    this.nextHandAt = 0;
    if (this.hooks.onHandComplete) this.hooks.onHandComplete({ table: this, winner: { id: w.player.id } });
  }

  /** Clear the per-hand `inHand` flag once a hand is over and its delay ran out. */
  clearHandFlags() {
    for (const seat of this.seats) {
      if (seat.player) seat.player.inHand = false;
    }
  }

  awardTournamentWinner() {
    this.clearHandFlags();
    const w = this.occupiedSeats().find((s) => s.player && s.player.stack > 0);
    if (!w || !w.player) return;
    if (this.tournament?.managed) {
      // The tournament room owns the field: this table only reports that it is
      // down to one player, and the room decides the overall winner.
      this.street = 'ended';
      this.nextHandAt = 0;
      this.emit({ type: 'flight_settled', seat: w.index, nick: w.player.nick });
      if (this.hooks.onFlightSettled) this.hooks.onFlightSettled(this, { id: w.player.id, nick: w.player.nick });
      return;
    }
    if (this.satellite) {
      this.tournament.winner = { nick: w.player.nick, id: w.player.id, prize: 0, ticket: this.tournament.ticket };
      this.emit({ type: 'tourney_win', nick: w.player.nick, id: w.player.id, prize: 0, ticket: this.tournament.ticket, tableName: this.cfg.name });
      this.street = 'ended';
      this.nextHandAt = 0;
      if (this.hooks.onTournamentEnd) this.hooks.onTournamentEnd(this, this.tournament.winner);
      return;
    }
    const prize = payoutFor(this.tournamentPayouts(this.tournamentField()), 1);
    w.player.stack += prize;
    this.tournament.winner = { nick: w.player.nick, id: w.player.id, prize };
    this.emit({ type: 'tourney_win', nick: w.player.nick, id: w.player.id, prize, tableName: this.cfg.name });
    this.street = 'ended';
    this.nextHandAt = 0;
    if (this.hooks.onTournamentEnd) this.hooks.onTournamentEnd(this, this.tournament.winner);
  }

  /** Single-table field size: everyone seated plus everyone already out. */
  tournamentField() {
    return Math.max(Number(this.tournament?.entrants) || 0, this.occupiedSeats().length + this.finished.length);
  }

  /**
   * Paid places for this event (OpenPlayers rule, tournament.js). A multi-table room
   * publishes the field-wide table on `tournament.payouts`; a single table
   * derives it from its own field.
   */
  tournamentPayouts(field = this.tournamentField()) {
    if (!this.tournament) return [];
    if (this.tournament.managed && Array.isArray(this.tournament.payouts)) return this.tournament.payouts;
    const { mode, ticket, ticketValue } = this.tournament;
    return payoutTable(field, this.tournament.prizePool, { mode, ticket, ticketValue });
  }

  startHand(now = Date.now()) {
    // One hand at a time: a second deal over a live hand loses every chip posted in it.
    if (this.street !== 'idle' && this.street !== 'ended') return;
    if (this.roomPaused?.()) return;
    if (this.tournament) {
      const { breakEndsAt } = breakState(this.tournament, now);
      const level = syncBlindClock(this.tournament, now);
      if (breakEndsAt) {
        const t = this.tournament;
        if (t.addon_chips && level > t.rebuy_until_level && !t.addonBreakUntil) {
          t.addonBreakUntil = breakEndsAt;
          this.hooks.onAddonBreak?.(this);
        }
        if (t.addon_chips && now < t.addonBreakUntil)
          this.emit({ type: 'addon_offer', until: t.addonBreakUntil, chips: t.addon_chips, price: t.addon_fee });
        this.nextHandAt = breakEndsAt;
        return;
      }
      this.applyTournamentLevel();
    }
    if (this.financialError) return;
    if (this.hooks.canStartHand && !this.hooks.canStartHand(this)) {
      // A GG room barrier (synchronized break, deal vote, seat pick, hand-for-hand) lifts on its
      // own; retry every tick, as for a withheld round, or the flight would never deal again.
      if (this.tournament?.payoutCurve === 'gg') this.waitingForRound = true;
      return;
    }
    // The hook belongs to the room, and a room lifting a barrier may have started this table.
    if (this.street !== 'idle' && this.street !== 'ended') return;
    this.prepareDeal();
    this.timeBankUsed = new Set();
    this.chessClockTurn = null;
    // A deferred "sit out next hand" takes effect before this deal.
    for (const seat of this.seats) {
      const p = seat.player;
      if (p?.pendingChips > 0) { p.stack += p.pendingChips; p.pendingChips = 0; }
      if (p?.sitOutNextHand) { p.sittingOut = true; p.sitOutNextHand = false; }
      // A reserved leave is cashed out by the server sweep; never deal the seat in meanwhile.
      if (p?.leaveAfterHand) p.sittingOut = true;
    }
    applyBigBlindSitOuts(this);
    // Sit-outs land just above: re-check that a waiter is not all that stops this deal.
    this.releaseWaitersIfShort();
    const ready = this.readySeats().filter(s=>!this.battleDealSeats||this.battleDealSeats.has(s.index));
    if (this.spin && this.handNo > 0 && ready.length === 1) { this.awardSpinWinner(); return; }
    if (this.tournament && this.handNo > 0 && ready.length === 1) { this.awardTournamentWinner(); return; }
    if (ready.length < 2 || (this.cfg.requireHuman && !ready.some(s => !s.player.isBot))) { this.street = 'idle'; return; }
    if (this.spin && this.handNo === 0) {
      // A Spin deals only at an observed stake and with all three seats filled.
      if (!this.spinStakeValid() || ready.length < SPIN_SEATS) { this.street = 'idle'; return; }
      if (!this.spinPayouts) this.drawSpin();
    }
    if (this.spinStarted()) this.applySpinBlinds();

    if (this.canDealRound && !this.canDealRound()) { this.waitingForRound = true; return; }
    this.waitingForRound = false;
    this.handNo++;
    // Freeze Mystery eligibility at the deal, across every flight in the event.
    this.bountyPots = [];
    this.bountyAwards = new Map();
    this.restoredKnockouts = null;
    this.handReturns = new Map();
    this.deck = shuffle(makeDeck(this.shortDeck));
    this.board = [];
    this.pot = 0;
    this.deadAntePot = 0;
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.betLevels = [];
    this.lastAggressor = null;
    this.result = null;
    this.allInEquity = null;
    this.showdown = false;
    this.boards = [];
    this.runRound = null;
    this.street = 'preflop';
    this.streetStartedAt = Date.now();
    this.history = [];
    this.log = [];
    this.handId = `${this.cfg.id}-${Date.now()}-${this.handNo}`;
    this.handStartStack = {};
    this.botHand = null;
    this.ghosts = [];
    this.rake = 0;
    // Blinds in force at the deal; a tournament level change mid-hand must not rewrite this hand's record.
    this.handBlinds = { sb: this.sb, bb: this.bb, ante: this.ante };
    this.handPosts = null;

    for (const s of this.seats) {
      const p = s.player;
      if (!p) continue;
      p.inHand = ready.includes(s);
      p.folded = !p.inHand;
      p.allIn = false;
      p.bet = 0;
      p.totalBet = 0;
      p.acted = false;
      p.actedAtBet = null;
      p.reveal = false;
      p.shown = [];
      p.showAtEnd = [];
      p.cards = [];
      p.lastAction = null;
      p.winAmount = 0;
      p.handsPlayed = (p.handsPlayed || 0) + 1;
      this.handStartStack[p.id] = p.stack;
    }

    let inHand = this.seats.filter((s) => s.player && s.player.inHand);
    // A voided tournament hand replays from the same button rotation.
    this.handStartButton = this.button;
    let idx = this.button;
    for (let i = 0; i < this.seats.length; i++) {
      idx = (idx + 1) % this.seats.length;
      const s = this.seats[idx];
      if (s.player && s.player.inHand) { this.button = idx; break; }
    }
    this.promoteWaitingBigBlind();
    inHand = this.seats.filter((s) => s.player && s.player.inHand);
    // Who was dealt this hand, so rewards still reach players who leave it (Rush fast folders).
    this.dealtIds = inHand.map((s) => s.player.id);
    // Bots learn only from hands no person was dealt into.
    this.botHand = { notes: [], calls: [], botsOnly: inHand.every((s) => s.player.isBot) };
    // empty seats are skipped
    const order = (from, pred = (s) => s.player && s.player.inHand) => {
      const out = [];
      for (let i = 0; i < this.seats.length; i++) {
        const s = this.seats[(from + i) % this.seats.length];
        if (pred(s)) out.push(s);
      }
      return out;
    };

    const postOrder = order(this.button + 1, (s) => s.player && s.player.inHand);
    let sbSeat, bbSeat;
    if (postOrder.length === 2) {
      sbSeat = this.seats[this.button];
      bbSeat = postOrder[0] === sbSeat ? postOrder[1] : postOrder[0];
      if (!sbSeat.player || !sbSeat.player.inHand) sbSeat = postOrder[0];
      if (bbSeat === sbSeat) bbSeat = postOrder[1];
    } else {
      sbSeat = postOrder[0];
      bbSeat = postOrder[1];
    }

    // Antes are dead money: straight into the pot, not part of the live bet to call.
    this.bbAnte = null;
    this.deadAnte = null;
    if (this.ante > 0 && this.anteMode === 'bb') {
      // G11: In 'bb' ante mode (TDA/GGPoker), SB and BB post blinds first, then BB posts the single table ante
      // directly into the dead ante pot (excluded from matched totalBet so short all-ins contest the full ante).
      this.blindShortfall = this.postBlind(sbSeat, this.sb, 'SB') + this.postBlind(bbSeat, this.bb, 'BB');
      if (bbSeat?.player && bbSeat.player.stack > 0) {
        const amt = Math.min(this.ante, bbSeat.player.stack);
        bbSeat.player.stack -= amt;
        this.pot += amt;
        this.deadAntePot += amt;
        // Only for the hand history: who posted it, since it is outside every totalBet.
        this.deadAnte = { id: bbSeat.player.id, amount: amt };
        if (bbSeat.player.stack === 0) bbSeat.player.allIn = true;
      }
    } else {
      if (this.ante > 0 && this.tournament?.anteMode !== 'big-blind') {
        for (const s of inHand) {
          const amt = this.commit(s.player, this.ante);
          s.player.bet -= amt;
          this.pot += amt;
          if (s.player.stack === 0) s.player.allIn = true;
        }
      }
      // Chips a short-stacked blind could not post. Preflop pot-limit sizing counts them as if
      // the full blinds were in (TDA 2026 rule 56); the pot that is paid out never does.
      this.blindShortfall = this.postBlind(sbSeat, this.sb, 'SB') + this.postBlind(bbSeat, this.bb, 'BB');
      if (this.ante > 0 && this.tournament?.anteMode === 'big-blind') {
        const p = bbSeat.player;
        const amount = this.commit(p, this.ante);
        p.bet -= amount;
        this.pot += amount;
        this.bbAnte = { id: p.id, amount };
        if (!p.stack) p.allIn = true;
      }
    }
    this.sbSeat = sbSeat ? sbSeat.index : -1;
    this.markMissedBlinds(this.bbSeat, bbSeat ? bbSeat.index : -1);
    this.bbSeat = bbSeat ? bbSeat.index : -1;
    this.postMissedBlinds(inHand, sbSeat, bbSeat);
    this.currentBet = this.bb;
    this.minRaise = this.bb;
    this.pendingDeal = { postOrder, sbSeat, bbSeat, straddleSeat: null, straddled: new Set() };
    if (this.openStraddleRound(this.bb * 2)) return;
    this.dealAndOpen();
  }

  /** Native straddle: everyone eligible is asked at once; auto-straddlers post without a prompt. */
  openStraddleRound(amount) {
    const d = this.pendingDeal;
    if (!d || !this.straddle || this.tournament || this.spin || this.bomb || (this.flip && this.handNo === 1)) return false;
    if (d.postOrder.filter((s) => s.player && s.player.inHand).length <= 2) return false;
    const candidates = straddleCandidates(this.seats, d.bbSeat.index, d.sbSeat.index, d.straddled);
    const auto = candidates.find((s) => s.player.autoStraddle && amount < s.player.stack + s.player.bet);
    if (auto) {
      this.postStraddle(auto, amount);
      return this.openStraddleRound(amount * 2);
    }
    const asked = candidates.filter((s) => !s.player.isBot && !s.player.sittingOut && !s.player.disconnected);
    if (!asked.length) return false;
    this.straddleRound = { amount, asked: new Set(asked.map((s) => s.player.id)), endsAt: Date.now() + STRADDLE_ASK_MS };
    this.emit({ type: 'straddle_ask', amount, endsAt: this.straddleRound.endsAt });
    return true;
  }

  postStraddle(seat, amountTo) {
    const p = seat.player;
    const add = Math.min(Math.max(0, amountTo - p.bet), p.stack);
    this.commit(p, add);
    p.lastAction = { action: 'Straddle', amount: p.bet };
    if (p.stack === 0) p.allIn = true;
    this.pendingDeal.straddled.add(p.id);
    // Only a straddle that sets the live bet moves the start of preflop action.
    if (p.bet > this.currentBet) {
      this.currentBet = p.bet;
      this.minRaise = p.bet;
      this.betLevels = [...this.betLevels, { to: p.bet, minRaise: p.bet, by: p.id, full: true }];
      this.pendingDeal.straddleSeat = seat;
    }
  }

  decideStraddle(playerId, decision) {
    const round = this.straddleRound;
    if (!round || !round.asked.has(playerId)) return { ok: false, error: 'No straddle to decide' };
    const seat = this.seatOf(playerId);
    const p = seat.player;
    if (decision === 'no') {
      round.asked.delete(playerId);
      if (!round.asked.size) this.closeStraddleRound();
      return { ok: true };
    }
    const allInTo = p.stack + p.bet;
    if (decision === 'yes' && !(round.amount < allInTo)) return { ok: false, error: 'Not enough chips to straddle' };
    if (decision !== 'yes' && decision !== 'allin') return { ok: false, error: 'Unknown straddle decision' };
    this.straddleRound = null;
    this.postStraddle(seat, decision === 'allin' ? allInTo : round.amount);
    // The next offer doubles the live bet: an all-in above the offer raises it (Codex #58).
    if (!this.openStraddleRound(Math.max(round.amount, this.currentBet) * 2)) this.dealAndOpen();
    return { ok: true };
  }

  closeStraddleRound() {
    this.straddleRound = null;
    this.dealAndOpen();
  }

  dealAndOpen() {
    const { postOrder, sbSeat, bbSeat, straddleSeat } = this.pendingDeal;
    this.pendingDeal = null;
    this.notePosts();
    // deal
    for (let round = 0; round < (this.flip ? 3 : this.holeCount); round++) {
      for (const s of postOrder) {
        if (s.player && s.player.inHand) s.player.cards.push(this.deck.pop());
      }
    }

    this.emit({ type: 'hand_start', handNo: this.handNo, button: this.button, sbSeat: sbSeat.index, bbSeat: bbSeat.index });

    if (isFlipOpeningHand(this.tournament, this.handNo)) {
      this.flipBurn = { endsAt: Date.now() + 8000 };
      for (const {player:p} of postOrder) if (p?.inHand) {
        p.flipBurnIndex = null;
        this.commit(p, p.stack);
        p.allIn = p.reveal = true;
      }
      this.notePosts();
      this.street = 'showdown';
      this.setActor(null);
      this.emit({ type: 'flip_burn' });
      return;
    }

    if (this.flipout) {
      for (const s of postOrder) {
        if (s.player && s.player.inHand) {
          if (s.player.stack > 0) this.commit(s.player, s.player.stack);
          s.player.allIn = true;
        }
      }
      this.notePosts();
      this.setActor(null);
      this.runout();
      return;
    }

    if (this.bomb) {
      this.collectBets();
      this.street = 'flop';
      this.board.push(...this.dealStreet('flop'));
      this.currentBet = 0;
      this.minRaise = this.bb;
      this.emit({ type: 'street', street: 'flop', board: this.board.map(cardStr), pot: this.pot });
      const first = this.nextActionSeat(this.button);
      this.setActor(first ? first.player.id : null);
      return;
    }
    // Pre-flop action starts left of the big blind (or of the straddle when one is posted);
    // with two players that is the small blind, as the rules require.
    this.progress(straddleSeat ? straddleSeat.index : bbSeat.index);
  }

  /** For the hand history: what stands in front of everyone before the first action (blinds, straddles, forced all-ins). */
  notePosts() {
    this.handPosts = this.seats.filter((s) => s.player?.inHand && s.player.bet > 0).map((s) => ({ id: s.player.id, amount: s.player.bet }));
  }

  /** Cash games owe a big blind after sitting out (native SitInCommand PostBlinds). */
  owesSitInBlind() {
    return !this.tournament && !this.spin && !this.elimination && !this.aof;
  }

  // Debt starts only when the big blind passes an absent seat, not on every missed hand.
  markMissedBlinds(previousBB, nextBB) {
    if (!this.owesSitInBlind() || previousBB < 0 || nextBB < 0) return;
    for (let step = 1; step <= this.seats.length; step++) {
      const index = (previousBB + step) % this.seats.length;
      const p = this.seats[index].player;
      if (p && p.sittingOut && p.stack > 0) p.missedBlinds = true;
      if (index === nextBB) break;
    }
  }

  // Returning players post a live big blind unless they already pay a blind this hand;
  // heads-up has no extra post.
  postMissedBlinds(inHand, sbSeat, bbSeat) {
    for (const s of inHand) {
      const p = s.player;
      if (!p.missedBlinds) continue;
      p.missedBlinds = false;
      if (s === bbSeat || s === sbSeat || inHand.length < 3) continue;
      this.postBlind(s, this.bb, 'Post Blind(s)');
    }
  }

  /** Posts a blind and returns how many chips of it the player was short. */
  postBlind(seat, amount, label) {
    if (!seat || !seat.player) return 0;
    const p = seat.player;
    const amt = Math.min(amount, p.stack);
    this.commit(p, amt);
    p.postedBlinds = (p.postedBlinds ?? 0) + amt;
    p.lastAction = { action: label, amount: amt };
    if (p.stack === 0) p.allIn = true;
    return Math.max(0, amount - amt);
  }

  commit(player, amount) {
    const amt = Math.min(amount, player.stack);
    player.stack -= amt;
    player.bet += amt;
    player.totalBet += amt;
    return amt;
  }

  nextActionSeat(fromIndex) {
    for (let i = 1; i <= this.seats.length; i++) {
      const s = this.seats[(fromIndex + i) % this.seats.length];
      if (s.player && s.player.inHand && !s.player.folded && !s.player.allIn) return s;
    }
    return null;
  }

  nextActiveSeat(fromIndex) {
    for (let i = 1; i <= this.seats.length; i++) {
      const s = this.seats[(fromIndex + i) % this.seats.length];
      if (s.player && s.player.inHand && !s.player.folded) return s;
    }
    return null;
  }

  /**
   * Show one, several or all hole cards to the table after the hand ended.
   * Anyone dealt in, folded or not, can reveal this way; later calls add more cards.
   */
  showCards(playerId, indices) {
    if (this.street !== 'ended') return { ok: false, error: 'Show cards at the end of the hand' };
    const seat = this.seatOf(playerId);
    const p = seat?.player;
    if (!p) return { ok: false, error: 'not seated' };
    // Native ShowMuck: anyone dealt into the hand may show, folded or not. Showing more later
    // adds to what is already shown; a shown card never goes back face down.
    if (!p.inHand || !p.cards.length) return { ok: false, error: 'Only a player dealt into the hand can show cards' };
    if (!Array.isArray(indices) || !indices.length) return { ok: false, error: 'Pick a card first' };
    const picked = [...new Set(indices.map(Number))]
      .filter((i) => Number.isInteger(i) && i >= 0 && i < p.cards.length)
      .sort((a, b) => a - b);
    if (!picked.length) return { ok: false, error: 'Pick a card first' };
    const before = p.shown || [];
    const added = picked.filter((i) => !before.includes(i));
    if (!added.length) return { ok: true, shown: before };
    p.shown = [...before, ...added].sort((a, b) => a - b);
    if (p.shown.length >= p.cards.length) p.reveal = true;
    this.emit({
      type: 'cards_shown',
      seat: seat.index,
      playerId: p.id,
      nick: p.nick,
      indices: p.shown,
      cards: added.map((i) => cardStr(p.cards[i])),
    });
    return { ok: true, shown: p.shown };
  }

  /**
   * Mark hole cards during a live hand to show them when it ends (OpenPlayers: the eye on the card).
   * The list replaces the last one, so an empty list takes every mark back.
   */
  markShowAtEnd(playerId, indices) {
    if (this.street === 'ended' || this.street === 'idle') return { ok: false, error: 'Show cards directly after the hand' };
    const p = this.seatOf(playerId)?.player;
    if (!p || !p.inHand || !p.cards.length) return { ok: false, error: 'Only a player dealt into the hand can mark cards' };
    if (!Array.isArray(indices)) return { ok: false, error: 'Pick a card first' };
    p.showAtEnd = [...new Set(indices.map(Number))]
      .filter((i) => Number.isInteger(i) && i >= 0 && i < p.cards.length)
      .sort((a, b) => a - b);
    return { ok: true, showAtEnd: p.showAtEnd };
  }

  /** The hand just ended: turn up every card a player marked during it. */
  revealMarkedCards() {
    for (const s of this.seats) {
      const p = s.player;
      if (!p?.showAtEnd?.length) continue;
      const marked = p.showAtEnd;
      p.showAtEnd = [];
      this.showCards(p.id, marked);
    }
  }

  /**
   * Sit out now, or finish the current hand first like the native "Sit out next
   * hand" item. Value false sits the player back in immediately.
   */
  requestSitOut(playerId, value) {
    const seat = this.seatOf(playerId);
    const p = seat?.player;
    if (!p) return { ok: false, error: 'not seated' };
    if (!value) {
      // Deal Me In needs dealMeInMin chips; native opens Get Chips instead.
      const min = dealMeInMin({ bb: this.bb, dealMin: Number(this.cfg.deal_min) || 0 });
      if (p.sittingOut && !this.tournament && !this.spin && p.stack < min) {
        return { ok: false, error: `You need at least ${min} chips to be dealt in. Top up first.` };
      }
      p.sittingOut = false;
      p.sitOutNextHand = false;
      p.sitOutAll = false;
      this.maybeStart();
      return { ok: true };
    }
    if (this.handInProgress() && p.inHand && !p.folded) p.sitOutNextHand = true;
    else p.sittingOut = true;
    return { ok: true };
  }

  /** Cash sit-out countdown (native KickOutTime): starts when a seat sits out, clears on return. */
  refreshSitOutClocks(now = Date.now(), waiting = 0) {
    const cash = !this.tournament && !this.spin;
    const rate = waiting > 0 ? 2 : 1; // native: twice as fast while players wait for a seat
    for (const seat of this.seats) {
      const p = seat.player;
      if (!p || p.isBot) continue;
      if (!cash || !p.sittingOut) { p.kickOutAt = 0; p.sitOutLeftMs = null; continue; }
      if (p.sitOutLeftMs == null) {
        p.sitOutLeftMs = SIT_OUT_KICK_MS;
      } else {
        p.sitOutLeftMs = Math.max(0, p.sitOutLeftMs - (now - p.sitOutClockAt) * (p.sitOutRate || 1));
      }
      p.sitOutClockAt = now;
      p.sitOutRate = rate;
      p.kickOutAt = now + p.sitOutLeftMs / rate;
    }
  }

  /** Seats whose sit-out time ran out and that are not in a live hand (SitOutTimeExpired). */
  expiredSitOuts(now = Date.now()) {
    if (this.tournament || this.spin) return [];
    return this.seats
      .map((s) => s.player)
      .filter((p) => p && p.sittingOut && p.kickOutAt && now >= p.kickOutAt && !(this.handInProgress() && p.inHand && !p.folded))
      .map((p) => p.id);
  }

  /** Arm or cancel a seat reservation (reservations.js); cash tables only. */
  setReservation(userId, kind, value) {
    const p = this.seatOf(userId)?.player;
    if (!p) return { ok: false, error: 'Take a seat first' };
    if (!RESERVATION_KINDS.includes(kind)) return { ok: false, error: 'Unknown reservation' };
    if (this.tournament || this.spin) return { ok: false, error: 'Not available in this game' };
    p[kind] = !!value;
    return { ok: true };
  }

  setAutoStraddle(userId, value) {
    const seat = this.seatOf(userId);
    if (!seat?.player) return { ok: false, error: 'Take a seat first' };
    seat.player.autoStraddle = !!value;
    return { ok: true };
  }

  straddleAskFor(viewerId) {
    const round = this.straddleRound;
    if (!round || !viewerId || !round.asked.has(viewerId)) return null;
    const p = this.seatOf(viewerId)?.player;
    if (!p) return null;
    const allInTo = p.stack + p.bet;
    return { amount: round.amount, allInTo, canStraddle: round.amount < allInTo, endsAt: round.endsAt };
  }

  setAutoMuck(userId, value) {
    const seat = this.seatOf(userId);
    if (seat?.player) seat.player.autoMuck = !!value;
    return { ok: true };
  }

  setInsurance() {
    return { ok: false, error: 'Choose insurance when buying the seat, before the draw' };
  }

  /** Per-player: whether to be offered running it more than once when all-in. Off means "once". */
  /** Remembered run-it choice: null asks each time, 1-3 answers for the player. */
  setRunPref(userId, value) {
    const seat = this.seatOf(userId);
    if (!seat?.player) return { ok: false, error: 'Take a seat first' };
    if (value !== null && !(Number.isInteger(value) && value >= 1 && value <= MAX_RUNS)) return { ok: false, error: 'Choose ask, or 1 to 3 runs' };
    seat.player.runPref = value;
    return { ok: true };
  }

  setRunItAsk(userId, value) {
    const seat = this.seatOf(userId);
    if (!seat?.player) return { ok: false, error: 'Take a seat first' };
    seat.player.runItAsk = !!value;
    return { ok: true };
  }

  setStraddle(value) {
    if (this.street !== 'idle' && this.street !== 'ended') return { ok: false, error: 'between hands only' };
    this.straddle = !!value;
    return { ok: true };
  }

  setActor(playerId) {
    this.actor = playerId;
    if (!playerId) return;
    // Every turn gets its own number; an action stamped with an older one is refused.
    this.turnNo += 1;
    const seat = this.seatOf(playerId);
    this.chessClockTurn = null;
    this.actionEndsAt = Date.now() + this.actionTimeMs;
    this.startChessClock(seat?.player);
    if (seat && seat.player && seat.player.isBot) {
      this.botActAt = Date.now() + Math.max(400, this.botSpeed * (0.5 + Math.random()));
    } else {
      this.botActAt = 0;
    }
    // Time Bank Cards are limited per action; a new turn starts a fresh count.
    this.timeBankAction = null;
    const actorCards = this.onChessClock(seat?.player) ? 0 : (seat?.player?.timeBankCards ?? 0);
    this.timeBankUsed = new Set(actorCards > 0 ? [] : [playerId]);
    this.emit({ type: 'turn', playerId, endsAt: this.actionEndsAt });
  }

  /** Spends one Time Bank Card on the current action (native TimeBankCardInfo1/2). */
  useTimeBank(playerId) {
    const seat = this.seatOf(playerId);
    if (!seat || !seat.player) return { ok: false, error: 'not seated' };
    if (this.actor !== playerId) return { ok: false, error: 'not your turn' };
    const p = seat.player;
    if (this.onChessClock(p)) return { ok: false, error: 'the chess clock replaces Time Bank Cards at this table' };
    const usedThisAction = this.timeBankAction?.playerId === playerId ? this.timeBankAction.used : 0;
    if (!canSpendCard({ cards: p.timeBankCards ?? 0, usedThisAction })) {
      return { ok: false, error: (p.timeBankCards ?? 0) > 0 ? 'time bank limit for this action' : 'no time bank cards' };
    }
    p.timeBankCards -= 1;
    this.timeBankAction = { playerId, used: usedThisAction + 1 };
    if (!canSpendCard({ cards: p.timeBankCards, usedThisAction: usedThisAction + 1 })) this.timeBankUsed.add(playerId);
    this.actionEndsAt += TB_CARD_SECONDS * 1000;
    this.emit({ type: 'timebank', playerId, seconds: TB_CARD_SECONDS, cards: p.timeBankCards, endsAt: this.actionEndsAt });
    return { ok: true, seconds: TB_CARD_SECONDS, cards: p.timeBankCards, endsAt: this.actionEndsAt };
  }

  /**
   * Featured final table chess clock (GGPoker's "Game Clock", as its client describes it): each
   * finalist holds one time budget for the whole final table. It replaces Time Bank Cards there
   * and runs from the start of each of their turns. Before the flop one turn lasts at most
   * CHESS_PREFLOP_MAX_MS. A player who has spent the whole clock still gets the normal action
   * time for every action. The lengths (budget, fallback seconds) are OpenPlayers values.
   */
  onChessClock(player) {
    return Number.isFinite(player?.chessClockMs);
  }

  /**
   * A new turn: the actor's chess clock runs instead of the normal action time. A player who is
   * not there (disconnected or away) keeps the normal action time and their clock, so an absent
   * finalist cannot hold the final table for the length of it. (OpenPlayers rule.)
   */
  startChessClock(player) {
    if (!this.onChessClock(player) || player.isBot || player.chessClockMs <= 0) return false;
    if (player.disconnected || player.away) return false;
    const budgetMs = this.street === 'preflop' ? Math.min(player.chessClockMs, CHESS_PREFLOP_MAX_MS) : player.chessClockMs;
    const startedAt = Date.now();
    this.chessClockTurn = { playerId: player.id, startedAt, budgetMs };
    this.actionEndsAt = startedAt + budgetMs;
    return true;
  }

  /** The actor has acted (or timed out): take the time they used off their chess clock. */
  stopChessClock(now = Date.now()) {
    const turn = this.chessClockTurn;
    this.chessClockTurn = null;
    const player = turn && this.seatOf(turn.playerId)?.player;
    if (!player) return;
    const used = Math.min(turn.budgetMs, Math.max(0, now - turn.startedAt));
    player.chessClockMs = Math.max(0, player.chessClockMs - used);
  }

  /**
   * The turn's chess-clock time is up. If that emptied the clock, the player gets the normal
   * action time once more for this action; returns true while they still hold the turn.
   */
  chessClockExpired(player) {
    const turn = this.chessClockTurn;
    if (turn?.playerId !== player.id) return false;
    const deadline = turn.startedAt + turn.budgetMs;
    this.stopChessClock(deadline);
    if (player.chessClockMs > 0) return false; // the pre-flop cap, with clock to spare: the turn is over
    this.actionEndsAt = deadline + this.actionTimeMs;
    this.emit({ type: 'chess_clock', playerId: player.id, ms: 0, endsAt: this.actionEndsAt });
    return true;
  }

  /** Every dealt-in player moves one hand closer to the next free card. */
  refillTimeBanks() {
    for (const s of this.seats) {
      const p = s.player;
      if (!p?.inHand) continue;
      const next = refillAfterHand({ cards: p.timeBankCards ?? TB_START_CARDS, hands: p.timeBankHands ?? 0 });
      p.timeBankCards = next.cards;
      p.timeBankHands = next.hands;
    }
  }

  toCall(player) {
    return Math.max(0, this.currentBet - player.bet);
  }

  /* ------------------------------ actions ------------------------------ */

  // Largest legal raise-to in a pot-limit game: the bet to call plus the pot after calling.
  // Preflop, a short blind is sized as if it had been posted in full.
  potLimitMax(player) {
    const nominal = this.street === 'preflop' ? this.blindShortfall || 0 : 0;
    const potAfterCall = this.pot + this.totalBets() + nominal + this.toCall(player);
    return Math.min(player.bet + player.stack, this.currentBet + potAfterCall);
  }

  // opts.auto marks an action taken by the server (timeout / sit-out) rather than by the player.
  act(playerId, action, amount = 0, opts = {}) {
    const seat = this.seatOf(playerId);
    if (!seat || !seat.player) return { ok: false, error: 'not seated' };
    const p = seat.player;
    if (this.actor !== playerId) return { ok: false, error: 'not your turn' };
    if (p.folded || p.allIn) return { ok: false, error: 'cannot act' };

    if (!opts.auto) p.missedTurns = 0;
    const call = this.toCall(p);
    // A short stack's all-in that cannot beat the bet arrives here as a call (opts.allInCall): it stays legal.
    if (this.aof && action === 'call' && !this.lastAggressor && !opts.allInCall) return { ok: false, error: 'all-in or fold only' };
    if (action === 'fold') {
      this.markFolded(seat);
    } else if (action === 'check') {
      if (call > 0) return { ok: false, error: 'cannot check' };
      p.lastAction = { action: 'Check', amount: 0 };
      p.acted = true;
      p.actedAtBet = this.currentBet;
      this.log.push({ nick: p.nick, action: 'check', street: this.street });
      this.emit({ type: 'action', seat: seat.index, playerId, action: 'check' });
    } else if (action === 'call') {
      if (call <= 0) return this.act(playerId, 'check', 0, opts);
      const paid = this.commit(p, Math.min(call, p.stack));
      if (p.stack === 0) p.allIn = true;
      p.lastAction = { action: 'Call', amount: paid };
      p.acted = true;
      p.actedAtBet = this.currentBet;
      this.log.push({ nick: p.nick, action: 'call', amount: paid, street: this.street });
      this.emit({ type: 'action', seat: seat.index, playerId, action: 'call', amount: paid, allIn: p.allIn });
    } else if (['bet', 'raise', 'allin'].includes(action)) {
      const maxTarget = p.bet + p.stack;
      let target = action === 'allin' ? maxTarget : Math.round(Number(amount) || 0);
      if (target > maxTarget) target = maxTarget;
      if (this.potLimit) target = Math.min(target, this.potLimitMax(p));
      if (target <= this.currentBet) {
        // An all-in that does not exceed the current bet is a call, never a "raise" that lowers the bet.
        if (action === 'allin' || target >= maxTarget) return this.act(playerId, 'call', 0, { ...opts, allInCall: true });
        return { ok: false, error: 'raise too small' };
      }
      const isAllIn = target === maxTarget;
      const raiseSize = target - this.currentBet;
      // A player who already acted may only raise again once the bet has grown by a full raise
      // since their last action; several short all-ins can add up to that.
      if (this.isRaiseLocked(p)) {
        if (action === 'allin') return this.act(playerId, 'call', 0, opts);
        return { ok: false, error: 'raise not allowed after a short all-in' };
      }
      if (this.aof && !isAllIn) return { ok: false, error: 'all-in or fold only' };
      if (!isAllIn && raiseSize < this.minRaise) return { ok: false, error: 'raise too small' };
      const isFullRaise = raiseSize >= this.minRaise;
      const paid = this.commit(p, target - p.bet);
      const previousBet = this.currentBet;
      this.currentBet = p.bet;
      if (isFullRaise) this.minRaise = raiseSize;
      this.betLevels = [...this.betLevels, { to: this.currentBet, minRaise: this.minRaise, by: p.id, full: isFullRaise }];
      if (p.stack === 0) p.allIn = true;
      for (const s of this.seats) {
        const other = s.player;
        if (!other || !other.inHand || other.folded || other.allIn || other.id === p.id) continue;
        // A short all-in leaves `acted` set: those players still owe a call, but see isRaiseLocked.
        if (isFullRaise) other.acted = false;
      }
      p.acted = true;
      p.actedAtBet = this.currentBet;
      this.lastAggressor = p.id;
      const label = previousBet === 0 ? 'Bet' : 'Raise';
      p.lastAction = { action: label, amount: target };
      this.log.push({ nick: p.nick, action: label.toLowerCase(), amount: target, street: this.street });
      this.emit({
        type: 'action', seat: seat.index, playerId, action: label.toLowerCase(),
        amount: target, paid, allIn: p.allIn, pot: this.pot + this.totalBets(),
      });
    } else {
      return { ok: false, error: 'unknown action' };
    }
    this.stopChessClock();
    this.afterAction(p);
    return { ok: true };
  }

  /** Fold the seat's player: logged and announced, and queued for a Rush move. */
  markFolded(seat) {
    const p = seat.player;
    p.folded = true;
    p.lastAction = { action: 'Fold', amount: 0 };
    if (this.rush && !p.isBot) p.rushQueued = true;
    this.log.push({ nick: p.nick, action: 'fold', street: this.street });
    this.emit({ type: 'action', seat: seat.index, playerId: p.id, action: 'fold' });
  }

  /**
   * Rush quick fold (Fast Fold): may this player fold now, before their turn?
   * Rule from the native-derived Codex replica (engine canQuickFold): a live Rush player with
   * chips may quick fold when facing a bet, or as the unopened big blind preflop even though
   * a check is free (`canCheck` lets the client warn). Any other free check uses Check/Fold.
   */
  quickFoldState(playerId) {
    const denied = { allowed: false, canCheck: false };
    if (!this.rush || this.straddleRound || !BETTING_STREETS.includes(this.street)) return denied;
    const seat = this.seatOf(playerId);
    const p = seat?.player;
    if (!p || !p.inHand || p.folded || p.allIn || p.stack <= 0) return denied;
    if (this.toCall(p) > 0) return { allowed: true, canCheck: false };
    const bigBlindOption = this.street === 'preflop' && seat.index === this.bbSeat && !p.acted;
    return bigBlindOption ? { allowed: true, canCheck: true } : denied;
  }

  /**
   * Fold out of turn on a Rush table. Chips already bet stay in the pot; the folder is
   * skipped when the action comes round. On the player's own turn it is a plain fold.
   */
  quickFold(playerId) {
    if (!this.quickFoldState(playerId).allowed) return { ok: false, error: 'cannot quick fold' };
    if (this.actor === playerId) return this.act(playerId, 'fold');
    const seat = this.seatOf(playerId);
    this.markFolded(seat);
    this.progress(seat.index, { keepActor: true });
    return { ok: true };
  }

  /**
   * Everyone dealt into the current (or just finished) hand, seated or departed mid-hand,
   * once each: { id, isBot, totalBet }. A player who sat down after the deal is not included.
   */
  handParticipants() {
    const byId = new Map();
    for (const g of this.ghosts) byId.set(g.id, { id: g.id, isBot: !!g.isBot, totalBet: g.totalBet });
    for (const s of this.seats) {
      const p = s.player;
      if (p?.inHand) byId.set(p.id, { id: p.id, isBot: !!p.isBot, totalBet: p.totalBet });
    }
    const dealt = this.dealtIds || [...byId.keys()];
    return dealt.filter((id) => byId.has(id)).map((id) => byId.get(id));
  }

  totalBets() {
    return this.seats.reduce((a, s) => a + (s.player ? s.player.bet : 0), 0)
      + this.ghosts.reduce((a, g) => a + g.bet, 0);
  }

  afterAction(p) {
    const seat = this.seatOf(p.id);
    this.progress(seat ? seat.index : this.button);
  }

  // Decide what happens after the player at `fromIndex` acted (or left): finish the hand,
  // close the betting round, or hand the action to the next player who owes a decision.
  progress(fromIndex, { keepActor = false } = {}) {
    if (this.straddleRound) return;
    if (!this.handInProgress()) return;
    const alive = this.activePlayers();
    if (alive.length <= 1) { this.finishByFold(alive[0]); return; }
    const contenders = alive.filter((s) => !s.player.allIn);
    const owesAction = (s) => !s.player.acted || s.player.bet < this.currentBet;
    // A lone player with chips behind has nobody left to bet against once the bet is matched.
    // Everyone else is all-in, so matching their largest bet is enough: a big blind all-in
    // for less than the small blind leaves the small blind nothing to call (the excess comes
    // back as an uncalled bet), rather than a fold to the nominal big blind.
    const highestAllIn = Math.max(0, ...alive.filter((s) => s.player.allIn).map((s) => s.player.bet));
    const loneAndMatched = contenders.length === 1 && contenders[0].player.bet >= Math.min(this.currentBet, highestAllIn);
    const pending = loneAndMatched ? [] : contenders.filter(owesAction);
    if (pending.length === 0) {
      // All-in or Fold has no post-flop betting: once the shoves are settled the board runs out.
      if (contenders.length <= 1 || this.aof) this.runout();
      else this.endStreet();
      return;
    }
    if (keepActor && this.actor) return;
    for (let i = 1; i <= this.seats.length; i++) {
      const s = this.seats[(fromIndex + i) % this.seats.length];
      if (pending.includes(s)) { this.setActor(s.player.id); return; }
    }
  }

  /**
   * A leaver's bet stays in the pot, but nobody has to answer it: the bet to call falls to the
   * highest bet anyone else made (folded and departed raises still stand), the minimum raise and
   * the levels go back to that point, and a player owes a new decision only if a full raise was
   * made after their last action (so a short all-in still does not reopen the betting).
   */
  retireLeaverBet(p) {
    const others = [
      ...this.seats.filter((s) => s.player && s.player !== p && s.player.inHand).map((s) => s.player.bet),
      ...this.ghosts.filter((g) => g.id !== p.id).map((g) => g.standing ?? g.bet),
    ];
    // Preflop the big blind is owed even when the blind itself has gone.
    const floor = this.street === 'preflop' ? this.bb : 0;
    const highest = Math.max(floor, ...others);
    if (this.currentBet <= highest) return;
    this.currentBet = highest;
    this.betLevels = this.betLevels.filter((l) => l.by !== p.id && l.to <= highest);
    const last = this.betLevels.at(-1);
    this.minRaise = last ? last.minRaise : this.bb;
    for (const s of this.seats) {
      const o = s.player;
      if (!o || o === p || !o.inHand || o.folded || o.allIn) continue;
      const reopened = this.betLevels.some((l) => l.full && l.by !== o.id && l.to > (o.actedAtBet ?? -1));
      o.acted = o.actedAtBet != null && !reopened;
    }
  }

  // A BB ante belongs to the whole table, even when the poster is all-in.
  // Keep it in totalBet for hand history but outside matched betting layers.
  wager(p) {
    return p.totalBet - (this.bbAnte?.id === p.id ? this.bbAnte.amount : 0);
  }

  handPots(contributions) {
    const result = buildPots(contributions);
    if (this.bbAnte?.amount && result.pots.length) result.pots[0].amount += this.bbAnte.amount;
    return result;
  }

  /**
   * Pots for settlement from every contribution this hand, including departed seats.
   * A layer only one live player paid into is credited straight back to them; a departed
   * seat cannot take chips back, so its (rare) unmatched layer stays in the top pot.
   */
  settlementPots() {
    const live = this.seats.filter((s) => s.player && s.player.totalBet > 0).map((s) => s.player);
    const contributions = [
      ...live.map((p) => ({ key: p.id, amount: this.wager(p), folded: !!p.folded })),
      ...this.ghosts.filter((g) => g.totalBet > 0).map((g) => ({ key: g, amount: this.wager(g), folded: true })),
    ];
    const { pots, returns } = this.handPots(contributions);
    this.handReturns = new Map();
    // Dead money rule: chips a player folded are never returned, whether the folder is still
    // seated (a Rush quick fold) or has left; their unmatched layer joins the top pot. Only a
    // live player's unmatched layer goes back to them.
    for (const r of returns) {
      const p = live.find((x) => x.id === r.key);
      if (p && (!p.folded || !pots.length)) {
        p.stack += r.amount; this.pot -= r.amount;
        this.handReturns.set(p.id, (this.handReturns.get(p.id) || 0) + r.amount);
      }
      else if (pots.length) pots[pots.length - 1].amount += r.amount;
    }
    if (this.deadAntePot > 0) {
      if (pots.length) {
        pots[0].amount += this.deadAntePot;
      } else {
        const eligible = this.seats.filter((s) => s.player && s.player.inHand && !s.player.folded).map((s) => s.player.id);
        pots.push({ amount: this.deadAntePot, eligible });
      }
    }
    return pots;
  }

  /** What a player really put into this hand's pots: their bets less any unmatched layer handed back. */
  investedBy(p) {
    return p.totalBet - (this.handReturns?.get(p.id) || 0);
  }

  // Give back the part of the largest bet that nobody matched, so it is never raked or contested.
  returnUncalledBet() {
    const bets = [
      ...this.seats.filter((s) => s.player).map((s) => ({ player: s.player, bet: s.player.bet })),
      ...this.ghosts.map((g) => ({ player: null, bet: g.bet })),
    ].sort((a, b) => b.bet - a.bet);
    // Dead money rule (see settlementPots): a folded top bet, i.e. a Rush big blind
    // quick-folded before anyone matched it, is never returned.
    if (bets.length < 2 || !bets[0].player || bets[0].player.folded) return 0;
    const excess = bets[0].bet - bets[1].bet;
    if (excess <= 0) return 0;
    const p = bets[0].player;
    p.bet -= excess;
    p.totalBet -= excess;
    p.stack += excess;
    if (p.stack > 0) p.allIn = false;
    this.emit({ type: 'uncalled', seat: p.seat, playerId: p.id, amount: excess });
    return excess;
  }

  burnFlipCard(id, index) {
    const p = this.seatOf(id)?.player;
    if (!this.flipBurn || Date.now() >= this.flipBurn.endsAt || !p?.inHand ||
        p.flipBurnIndex != null || p.cards.length !== 3 || !Number.isInteger(index) || index < 0 || index > 2)
      return { ok:false, error:'No card to burn' };
    p.flipBurnIndex = index;
    if (this.activePlayers().every(s => s.player.flipBurnIndex != null)) this.finishFlipBurn();
    return { ok:true };
  }

  finishFlipBurn() {
    this.flipBurn = null;
    for (const {player:p} of this.activePlayers()) if (p.cards.length === 3) p.cards.splice(p.flipBurnIndex ?? 2,1);
    this.runBoards(2);
  }

  runout() {
    this.collectBets();
    this.street = 'showdown';
    this.actor = null;
    const alive = this.activePlayers().filter((s) => !s.player.folded);
    // Once betting is locked by all-ins, every contender's hand is public before odds or cards to come.
    for (const s of alive) s.player.reveal = true;
    const contributions = [
      ...this.seats.filter((s) => s.player?.inHand && s.player.totalBet > 0)
        .map((s) => ({ key: s.player.id, amount: this.wager(s.player), folded: !!s.player.folded })),
      ...this.ghosts.filter((g) => g.totalBet > 0).map((g) => ({ key: g, amount: this.wager(g), folded: true })),
    ];
    const pots = this.handPots(contributions).pots;
    const equity = allInEquity(alive.map((s) => ({ id: s.player.id, seat: s.index, cards: s.player.cards })), this.board, {
      shortDeck: this.shortDeck, omaha: this.omaha, pots, decimalPlaces: this.tournament?.flipGoFinal ? 2 : 1,
    });
    this.allInEquity = equity && { handNo: this.handNo, board: this.board.map(cardStr), ...equity };
    if (this.openRunRound()) return;
    this.runBoards(1);
  }

  /** Whether a run-it choice can ever be offered here: cash tables, not Rush, AoF, Spin or tournaments. */
  offersRunIt() {
    return !this.tournament && !this.spin && !this.aof && !this.rush;
  }

  /** Cash all-ins with cards to come: the all-in players choose to run it 1-3 times. */
  openRunRound() {
    // Cash tables only: not tournaments, Spin, All-in or Fold, fast-fold Rush or the first-hand flip.
    if (!this.offersRunIt() || this.flip || this.board.length >= 5) return false;
    const maxRuns = availableRuns(this.board, this.deck);
    if (maxRuns < 2) return false;
    const alive = this.activePlayers().filter((s) => !s.player.folded);
    if (alive.length < 2) return false;
    const humans = alive.filter((s) => !s.player.isBot);
    if (!humans.length || humans.some((s) => s.player.runItAsk === false || s.player.runPref === 1)) return false;
    const asked = humans.filter((s) => !s.player.disconnected && !s.player.sittingOut);
    // "All must agree": an absent player with no saved choice counts as once, so the board runs once.
    const absent = humans.filter((s) => !asked.includes(s));
    if (!asked.length || absent.some((s) => !s.player.runPref)) return false;
    const absentChoices = new Map(absent.map((s) => [s.player.id, Math.min(maxRuns, s.player.runPref)]));
    // All-in hands are tabled before the players decide.
    for (const s of alive) s.player.reveal = true;
    const remembered = new Map(asked.filter((s) => s.player.runPref).map((s) => [s.player.id, Math.min(maxRuns, s.player.runPref)]));
    if (remembered.size === asked.length) {
      this.runBoards(agreedRuns([...remembered.values(), ...absentChoices.values()]));
      return true;
    }
    this.runRound = { maxRuns, asked: new Set(asked.map((s) => s.player.id)), choices: remembered, absentChoices, endsAt: Date.now() + RUN_ASK_MS };
    this.emit({ type: 'run_ask', endsAt: this.runRound.endsAt, maxRuns });
    return true;
  }

  /** Rabbit hunt: the undealt cards, only for players who were dealt into the hand that just ended. */
  rabbitCardsFor(viewerId) {
    if (this.street !== 'ended' || this.board.length >= 5) return null;
    const p = viewerId ? this.seatOf(viewerId)?.player : null;
    if (!p || !p.inHand) return null;
    const deck = [...this.deck];
    const cards = [];
    while (cards.length < 5 - this.board.length && deck.length) cards.push(cardStr(deck.pop()));
    return cards;
  }

  runAskFor(viewerId) {
    const round = this.runRound;
    if (!round || !viewerId || !round.asked.has(viewerId)) return null;
    return { endsAt: round.endsAt, maxRuns: round.maxRuns, chosen: round.choices.get(viewerId) ?? null };
  }

  decideRuns(playerId, runs) {
    const round = this.runRound;
    if (!round || this.street !== 'showdown' || !round.asked.has(playerId)) return { ok: false, error: 'Nothing to decide' };
    if (round.choices.has(playerId)) return { ok: false, error: 'Already chosen' };
    if (!Number.isInteger(runs) || runs < 1 || runs > round.maxRuns) return { ok: false, error: `Choose 1 to ${round.maxRuns} runs` };
    round.choices.set(playerId, runs);
    // Once anyone picks a single run, nothing anyone else says can change it.
    if (runs === 1 || round.choices.size === round.asked.size) this.closeRunRound();
    return { ok: true };
  }

  /**
   * A player leaves while the run-it choice is open: the others keep their answers and the clock,
   * and the board runs at once if nobody still has to answer. False when the leaver was the last
   * opponent, so the hand ends by fold instead.
   */
  leaveRunRound(playerId) {
    if (this.activePlayers().length < 2) return false;
    const round = this.runRound;
    round.asked.delete(playerId);
    round.choices.delete(playerId);
    round.absentChoices.delete(playerId);
    if (round.choices.size === round.asked.size) this.closeRunRound();
    return true;
  }

  closeRunRound() {
    const round = this.runRound;
    if (!round) return;
    this.runRound = null;
    if (this.street !== 'showdown') return; // the hand already ended (a leaver folded): never pay twice
    // A player who did not answer in time counts as "once".
    const choices = [...round.asked].map((id) => round.choices.get(id) ?? 1);
    this.runBoards(agreedRuns([...choices, ...round.absentChoices.values()]));
  }

  /** Deal the rest of the board once, or several boards that all keep the cards already dealt. */
  runBoards(runs) {
    runs = Math.min(runs, availableRuns(this.board, this.deck));
    if (runs < 1) throw new RangeError('Insufficient cards for one board');
    if (runs <= 1) {
      while (this.board.length < 5) {
        if (this.board.length === 0) this.board.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
        else this.board.push(this.deck.pop());
      }
      this.emit({ type: 'runout', board: this.board.map(cardStr) });
      this.nextHandAt = this.handClearAt = Date.now() + this.showdownDelay;
      this.doShowdown();
      return;
    }
    this.runoutMulti(runs);
  }

  runoutMulti(runs) {
    this.street = 'showdown';
    this.actor = null;
    this.collectBets();
    const alive = this.activePlayers().filter((s) => !s.player.folded);
    if (alive.length < 2) { this.doShowdown(); return; }
    const shared = this.board.length;
    const dealt = boardsFor(this.board, this.deck, runs);
    this.deck = dealt.deck;
    const boards = dealt.boards;
    const evaluate = (board) => alive.map((s) => {
      const p = s.player;
      const best = this.omaha ? bestOmaha(p.cards, board) : bestHoldem(p.cards, board, this.shortDeck);
      return { seat: s.index, player: p, score: best.score, name: best.name, cards: best.cards };
    });
    const scored = boards.map(evaluate);
    // Same native settlement as a single board, including chips left by departed seats.
    const pots = this.settlementPots().map((pot) => ({ amount: pot.amount, ids: pot.eligible }));
    const rake = this.computeRake(this.pot);
    this.rake = rake;
    let remain = rake;
    for (const pot of pots) {
      const take = Math.min(pot.amount, remain);
      pot.amount -= take;
      remain -= take;
      if (remain <= 0) break;
    }

    const results = [];
    // Each board's own winners, so the table can name them board by board.
    const byBoard = boards.map(() => []);
    const award = (scoredBoard, amount, boardIndex, eligible) => {
      if (amount <= 0 || !eligible.length) return;
      const candidates = scoredBoard.filter((sc) => eligible.includes(sc.player.id));
      if (!candidates.length) return;
      let best = null;
      for (const sc of candidates) if (!best || compareScores(sc.score, best.score) > 0) best = sc;
      const tied = candidates.filter((sc) => compareScores(sc.score, best.score) === 0);
      const order = oddChipOrder(tied.map((sc) => sc.seat), this.button, this.seats.length);
      const winners = order.map((seat) => tied.find((sc) => sc.seat === seat));
      const share = Math.floor(amount / winners.length);
      let remainder = amount - share * winners.length;
      for (const w of winners) {
        let amt = share;
        if (remainder > 0) { amt++; remainder--; }
        w.player.stack += amt;
        w.player.winAmount += amt;
        const onBoard = byBoard[boardIndex].find((r) => r.id === w.player.id);
        if (onBoard) onBoard.amount += amt;
        else byBoard[boardIndex].push({ id: w.player.id, nick: w.player.nick, seat: w.seat, amount: amt, hand: w.name });
        const prior = results.find((r) => r.id === w.player.id);
        if (prior) {
          prior.amount += amt;
          prior.contested = prior.contested || eligible.length > 1;
          prior.boards = [...new Set([...(prior.boards || []), boardIndex])];
        } else {
          results.push({
            id: w.player.id, nick: w.player.nick, seat: w.seat, amount: amt,
            hand: w.name, cards: w.cards.map(cardStr), board: boardIndex, boards: [boardIndex],
            contested: eligible.length > 1, invested: this.investedBy(w.player),
          });
        }
      }
    };

    for (const pot of pots) {
      splitAmount(pot.amount, runs).forEach((amount, run) => award(scored[run], amount, run, pot.ids));
    }

    // Every hand was tabled when the players chose how many times to run it.
    for (const sc of alive) sc.player.reveal = true;
    this.board = boards[0];
    this.boards = boards;
    const summary = {
      pot: this.pot, rake, board: boards[0].map(cardStr), boards: boards.map((b) => b.map(cardStr)), runs,
      winners: results, byBoard, shared, runItTwice: true, reason: 'showdown',
      showFirst: this.showdownFirstSeat(alive.map((sc) => sc.index)),
      hands: alive.map((s) => ({ seat: s.index, nick: s.player.nick, cards: s.player.cards.map(cardStr) })),
    };
    this.result = this.publicShowdown(summary);
    this.street = 'ended';
    // The boards come out one by one and each winner is named in turn before the usual clear.
    this.nextHandAt = this.handClearAt = Date.now() + this.showdownDelay + runPresentationMs(runs, shared);
    this.emit({ type: 'win', ...this.result });
    this.revealMarkedCards();
    this.saveHand(summary);
    this.updateMissionProgress(results[0] || null);
  }

  collectBets() {
    this.returnUncalledBet();
    for (const s of this.seats) {
      if (!s.player) continue;
      this.pot += s.player.bet;
      s.player.bet = 0;
    }
    for (const g of this.ghosts) {
      this.pot += g.bet;
      g.bet = 0;
      g.standing = 0;
    }
    this.currentBet = 0;
  }

  endStreet() {
    this.collectBets();
    this.actor = null;
    if (this.street === 'river') { this.doShowdown(); return; }
    if (this.street === 'preflop') this.street = 'flop';
    else if (this.street === 'flop') this.street = 'turn';
    else if (this.street === 'turn') this.street = 'river';
    this.board.push(...this.dealStreet(this.street));
    for (const s of this.seats) {
      if (s.player) { s.player.acted = false; s.player.actedAtBet = null; s.player.lastAction = null; }
    }
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.betLevels = [];
    this.lastAggressor = null;
    this.emit({ type: 'street', street: this.street, board: this.board.map(cardStr), pot: this.pot });
    this.progress(this.button);
  }

  dealStreet(street) {
    const out = [];
    if (street === 'flop') out.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
    else out.push(this.deck.pop());
    return out;
  }

  // "No flop, no drop": hands that end before the flop are not raked.
  rakeFor(pot) {
    return this.board.length >= 3 ? this.computeRake(pot) : 0;
  }

  computeRake(pot) {
    if (this.tournament || this.spin || pot <= 0 || this.rakePercent <= 0) return 0;
    const raw = Math.floor((pot * this.rakePercent) / 100);
    const minRake = this.cfg.chip_economy ? 1 : 0;
    return Math.min(Math.max(raw, minRake), this.rakeCap, pot);
  }

  finishByFold(winnerSeat) {
    this.flipBurn = null;
    this.runRound = null; // a pending run-it choice dies with the hand: it must never settle again
    if (!this.handInProgress()) return;
    this.collectBets();
    const winner = winnerSeat ? winnerSeat.player : null;
    const rake = winner ? this.rakeFor(this.pot) : 0;
    this.rake = rake;
    const award = this.pot - rake;
    if (winner) {
      winner.stack += award;
      winner.winAmount = award;
    }
    const summary = {
      pot: this.pot,
      rake,
      winners: winner ? [{ id: winner.id, nick: winner.nick, amount: award, hand: null, contested: false, invested: this.investedBy(winner) }] : [],
      board: this.board.map(cardStr),
      reason: 'fold',
    };
    for (const s of this.seats) if (s.player) s.player.insurance = false;
    this.result = summary;
    this.street = 'ended';
    this.actor = null;
    this.nextHandAt = this.handClearAt = Date.now() + (winner && winner.isBot ? FOLD_WIN_BOT_MS : FOLD_WIN_MS);
    this.emit({ type: 'win', ...summary });
    this.revealMarkedCards();
    this.saveHand(summary);
    this.updateMissionProgress(winner);
  }

  doShowdown() {
    this.collectBets();
    const alive = this.activePlayers().filter((s) => !s.player.folded);
    const scored = alive.map((s) => {
      const p = s.player;
      const best = this.omaha ? bestOmaha(p.cards, this.board) : bestHoldem(p.cards, this.board, this.shortDeck);
      return { seat: s.index, player: p, score: best.score, name: best.name, cards: best.cards };
    });
    // Native settlement (server/pots.js): merged contribution layers, unmatched layers returned.
    const pots = this.settlementPots().map((pot) => ({
      amount: pot.amount,
      eligible: scored.filter((sc) => pot.eligible.includes(sc.player.id)),
    }));
    const rake = this.rakeFor(this.pot);
    this.rake = rake;
    if (rake > 0 && pots.length) {
      let remain = rake;
      for (const pot of pots) {
        const take = Math.min(pot.amount, remain);
        pot.amount -= take;
        remain -= take;
        if (remain <= 0) break;
      }
    }
    const results = [];
    for (const [potIndex, pot] of pots.entries()) {
      if (!pot.eligible.length) continue;
      let best = null;
      for (const sc of pot.eligible) {
        if (!best || compareScores(sc.score, best.score) > 0) best = sc;
      }
      const tied = pot.eligible.filter((sc) => compareScores(sc.score, best.score) === 0);
      // Odd chips go clockwise from the first winner left of the button (native settlePots).
      const order = oddChipOrder(tied.map((sc) => sc.seat), this.button, this.seats.length);
      const winners = order.map((seat) => tied.find((sc) => sc.seat === seat));
      const share = Math.floor(pot.amount / winners.length);
      let remainder = pot.amount - share * winners.length;
      for (const w of winners) {
        let amt = share;
        if (remainder > 0) { amt++; remainder--; }
        w.player.stack += amt;
        w.player.winAmount += amt;
        results.push({
          id: w.player.id, nick: w.player.nick, seat: w.seat, amount: amt,
          hand: w.name, cards: w.cards.map(cardStr), pot: pot.amount, potIndex,
          contested: pot.eligible.length > 1, invested: this.investedBy(w.player),
        });
      }
    }
    // The last pot the busted player contested identifies who covered their full all-in.
    this.bountyPots = pots.map((pot, potIndex) => ({
      eligible: pot.eligible.map(sc => sc.player.id),
      winners: results.filter(result => result.potIndex === potIndex),
    }));
    this.bountyAwards = new Map();
    // A checked-through river tables every live hand; betting showdowns retain auto-muck.
    const checkedRiver = this.street === 'river' && this.lastAggressor == null;
    const winnerIds = new Set(results.map((r) => r.id));
    const showFirst = this.showdownFirstSeat(scored.map((sc) => sc.seat));
    for (const sc of scored) {
      const p = sc.player;
      // The first seat to show (a called last aggressor, or on a check-down the first live seat
      // left of the button) must table the hand: nobody has shown yet, so it cannot muck.
      if (checkedRiver || winnerIds.has(p.id) || !p.autoMuck || p.id === this.lastAggressor || sc.seat === showFirst) p.reveal = true;
    }
    const summary = {
      pot: this.pot,
      rake,
      board: this.board.map(cardStr),
      winners: results,
      hands: scored.map((s) => ({
        seat: s.seat, nick: s.player.nick, cards: s.player.cards.map(cardStr), hand: s.name,
      })),
      reason: 'showdown',
      showFirst,
    };
    const badBeat = this.payBadBeatJackpot(scored, pots, results);
    if (badBeat) summary.badBeat = badBeat;
    this.result = this.publicShowdown(summary);
    this.street = 'ended';
    this.actor = null;
    this.nextHandAt = this.handClearAt = Date.now() + this.showdownDelay;
    this.emit({ type: 'win', ...this.result });
    this.revealMarkedCards();
    this.saveHand(summary);
    this.updateMissionProgress(results[0]);
  }

  /** Main and side pot piles collected so far this hand (public: amounts only). */
  livePots() {
    if (!['preflop', 'flop', 'turn', 'river', 'showdown'].includes(this.street)) return [];
    const pots = collectedPots([
      ...this.seats.filter((s) => s.player?.inHand).map((s) => ({ key: s.player.id, totalBet: this.wager(s.player), bet: s.player.bet, folded: s.player.folded })),
      ...this.ghosts.map((g) => ({ key: g, totalBet: this.wager(g), bet: g.bet, folded: true })),
    ]);
    if (this.bbAnte?.amount) pots[0] = (pots[0] || 0) + this.bbAnte.amount;
    if (this.deadAntePot > 0) pots[0] = (pots[0] || 0) + this.deadAntePot;
    return pots;
  }

  /** Cash Hold'em/Omaha only: native excludes AoF and featured tables (HandHistory.getBadBeatJackpotSummaryVo). */
  badBeatEligible() {
    return !this.cfg.chip_economy && !this.elimination && !this.aof && !this.shortDeck && typeof this.hooks.jackpotPool === 'function';
  }

  /** Pays the Bad Beat Jackpot into stacks when a qualifying hand loses at showdown. */
  payBadBeatJackpot(scored, pots, results) {
    if (!this.badBeatEligible() || scored.length < 2) return null;
    // Players who folded and left mid-hand are kept as ghosts; they were dealt in too.
    const departed = new Map(this.ghosts.map((g) => [g.id, g]));
    const seated = this.seats.filter((s) => s.player?.inHand).map((s) => s.player.id);
    const payout = badBeatPayout({
      pool: this.hooks.jackpotPool(),
      omaha: this.omaha,
      pots: pots.map((pot, potIndex) => ({
        eligibleIds: pot.eligible.map((sc) => sc.player.id),
        winnerIds: results.filter((r) => r.potIndex === potIndex).map((r) => r.id),
      })),
      dealtIn: [...new Set([...seated, ...departed.keys()])],
      scored: scored.map((sc) => ({
        id: sc.player.id, score: sc.score, hole: sc.player.cards.map(cardStr), best: sc.cards.map(cardStr),
      })),
    });
    if (!payout) return null;
    // Seated recipients are paid into their stack; departed ones through onBadBeatJackpot (wallet).
    const shares = payout.shares.map((share) => {
      const seat = this.seatOf(share.id);
      if (seat?.player) {
        seat.player.stack += share.amount;
        return { ...share, nick: seat.player.nick, seat: seat.index, departed: false };
      }
      return { ...share, nick: departed.get(share.id)?.nick || '', seat: -1, departed: true };
    });
    const badBeat = { total: payout.total, shares };
    this.hooks.onBadBeatJackpot?.(this, badBeat);
    this.emit({ type: 'bad_beat_jackpot', ...badBeat });
    return badBeat;
  }

  updateMissionProgress(winner) {
    this.refillTimeBanks();
    if (this.hooks.onHandComplete) {
      this.hooks.onHandComplete({ table: this, winner, summary: this.result });
    }
  }

  /**
   * The showdown summary every listener may see: hands that were mucked keep their
   * seat (for the reveal order) but lose their cards. The full summary is only saved
   * to hand history, which filters per viewer on read.
   */
  /** Seat that turns its cards first: the last aggressor, else the first live seat left of the button. */
  showdownFirstSeat(seats) {
    const aggressor = this.lastAggressor != null ? this.seatOf(this.lastAggressor) : null;
    if (aggressor && seats.includes(aggressor.index)) return aggressor.index;
    const n = this.seats.length;
    for (let i = 1; i <= n; i++) {
      const seat = (this.button + i) % n;
      if (seats.includes(seat)) return seat;
    }
    return null;
  }

  publicShowdown(summary) {
    const revealed = (seat) => !!this.seats[seat]?.player?.reveal;
    return {
      ...summary,
      hands: (summary.hands || []).map((h) => (revealed(h.seat) ? h : { ...h, cards: null, hand: null })),
    };
  }

  /**
   * Store this hand's history. A refused write (the hook returns false, e.g. a busy database)
   * is retried on a later tick with the very record built here: between the two, a tournament
   * may balance or break tables and move this hand's players away, so the retry must never
   * re-read the seats.
   */
  saveHand(summary) {
    if (!this.hooks.onHandSave) return true;
    const record = this.pendingHandSave || this.handRecord(summary);
    if (this.hooks.onHandSave({ ...record }) === false) { this.pendingHandSave = record; return false; }
    this.pendingHandSave = null;
    return true;
  }

  /** The hand-history record of the hand that just ended, as the seats hold it now. */
  handRecord(summary) {
    // A replacement may sit before settlement. Only the original player owns that hand.
    const players = this.seats.filter(s => s.player && !this.ghosts.some(g =>
      g.history && (g.id === s.player.id || g.history.seat === s.index))).map((s) => ({
      id: s.player.id, nick: s.player.nick, stack: s.player.stack,
      cards: s.player.cards.map(cardStr), folded: s.player.folded, inHand: s.player.inHand,
      win: s.player.winAmount, totalBet: this.investedBy(s.player),
      ...(this.handReturns?.has(s.player.id) ? { returned: this.handReturns.get(s.player.id) } : {}),
      shownIndices: s.player.reveal ? s.player.cards.map((_, i) => i) : [...(s.player.shown || [])],
      seat: s.index, isBot: s.player.isBot, showed: !!s.player.reveal || (s.player.shown || []).length > 0,
    }));
    for (const g of this.ghosts) {
      if (!g.history) continue;
      players.push({
        id: g.id, nick: g.nick, stack: g.history.stack, cards: g.history.cards.map(cardStr), folded: true, inHand: true,
        win: 0, totalBet: g.totalBet, seat: g.history.seat, isBot: g.isBot, showed: false,
      });
    }
    const hero = this.humans()[0];
    return {
      tournamentId: this.cfg.tournamentId ?? null,
      handId: this.handId, handNo: this.handNo, tableId: this.cfg.id, tableName: this.cfg.name, game: this.cfg.game,
      players, board: this.board.map(cardStr), pot: summary.pot, result: summary,
      heroCards: hero ? hero.cards.map(cardStr).join(' ') : '',
      actions: [...(this.log || [])],
      meta: { button: this.button, tableSeats: this.cfg.seats, ...(this.tournament?.goAwards ? {goAwards:[...this.tournament.goAwards]} : {}), blinds: this.handBlinds || null,
        ...(this.handPosts ? { posts: this.handPosts } : {}), ...(this.cfg.chip_economy ? { wholeChips: true } : {}),
        ...(this.handBlinds?.ante > 0 ? {anteMode: this.tournament?.anteMode || 'per-player', ...(this.bbAnte ? {bbAnte: {...this.bbAnte}} : {}), ...(this.deadAnte ? {deadAnte: {...this.deadAnte}} : {})} : {}),
        ...(this.spinProduct ? { spin: { productKey: this.spinProduct.key, entryRaw: this.spinProduct.entryRaw,
          startingChips: this.spinStartingChips, multiplier: this.spinMultiplier,
          prizePool: this.spinPrize, prizes: this.spinPayouts } } : {}) },
    };
  }

  /* ------------------------------ tick / bots ------------------------------ */

  /**
   * Cash tables pause the next deal for a busted human so they can reload.
   * Returns true when a window was opened (and nextHandAt pushed out by it).
   */
  openRebuyWindow(now = Date.now()) {
    if ((this.tournament && !this.tournament.rebuy_max) || this.spin) return false;
    // Chips already pending for the next deal count as the reload.
    const busted = this.humans().filter((p) => p.stack <= 0 && !p.rebuyPrompted && !p.rebuyDeclined && !(p.pendingTopUp > 0) && !(p.pendingChips > 0) && (!this.tournament || this.hooks.mayRebuy?.(this,p)));
    if (!busted.length) return false;
    const until = now + REBUY_WINDOW_MS;
    this.rebuyHoldUntil = until;
    this.nextHandAt = Math.max(this.nextHandAt || 0, until);
    for (const p of busted) {
      p.rebuyPrompted = true;
      // Kept on the player so a refresh or reconnect can bring the timed prompt back.
      p.rebuyOfferUntil = until;
    }
    // A restart may replay the last checkpoint. Never show a later deadline on replay.
    if (this.tournament && this.hooks.saveRebuyWindow?.(this) === false) {
      for (const p of busted) { p.rebuyPrompted = false; p.rebuyOfferUntil = 0; }
      this.rebuyHoldUntil = 0;
      this.nextHandAt = now + 1000;
      return true;
    }
    for (const p of busted) {
      this.emit({
        type: 'rebuy_offer',
        playerId: p.id,
        nick: p.nick,
        until,
        min: Math.max(0, Number(this.cfg.min_buyin) - p.stack),
        max: Math.max(0, Number(this.cfg.max_buyin) - p.stack),
      });
    }
    return true;
  }

  /** A reload clears the prompt; when every busted player reloaded, deal sooner. */
  clearRebuyHold(playerId) {
    const seat = this.seatOf(playerId);
    if (seat?.player) { seat.player.rebuyPrompted = false; seat.player.rebuyOfferUntil = 0; seat.player.rebuyDeclined = false; }
    this.rebuyHoldUntil = 0;
    const stillWaiting = this.humans().some((p) => p.stack <= 0 && p.rebuyPrompted);
    if (stillWaiting) return;
    if (this.cfg.requireHuman && !this.nextHandAt && this.street === 'idle' && seat?.player?.stack > 0) {
      this.nextHandAt = Math.max(Date.now() + 1500, this.handClearAt || 0);
    }
    if (this.nextHandAt && (this.street === 'ended' || this.street === 'idle')) {
      // Sooner, but never before the last hand has cleared off the table.
      this.nextHandAt = Math.min(this.nextHandAt, Math.max(Date.now() + 1500, this.handClearAt || 0));
    }
  }

  /**
   * A busted player who has left will not reload: the post-hand tick opens no rebuy offer for
   * them, and an offer they already had no longer counts as awaited, so the table is not held
   * for an answer nobody can give. A later reload (clearRebuyHold) takes the mark off again.
   */
  declineRebuy(playerId) {
    const player = this.seatOf(playerId)?.player;
    if (!player) return;
    if (player.rebuyPrompted) {
      const deadline = player.rebuyOfferUntil;
      this.clearRebuyHold(playerId);
      // Keep the offer identity for retries, but never show the declined prompt.
      player.rebuyOfferUntil = deadline;
    }
    player.rebuyDeclined = true;
  }

  /** Recompute this flight's blinds when the shared tournament level moved. */
  applyTournamentLevel() {
    if (!this.tournament) return;
    const level = clampTournamentLevel(this.tournament.level,this.tournament);
    if (this.appliedLevel === level) return;
    this.appliedLevel = level;
    this.setTournamentBlinds(level);
    this.levelStartedAt = Number(this.tournament.levelStartedAt) || this.levelStartedAt;
    const nextBlindAt = this.tournament.levelEveryHands > 0 ? null : levelDeadline(this.tournament, this.levelStartedAt, Number(this.tournament.blindEvery || 0) * 60000);
    this.emit({ type: 'blinds_up', sb: this.sb, bb: this.bb, ante: this.ante, level, nextBlindAt });
  }

  /** Blinds and ante for a tournament level; the bomb-pot ante rule never applies to events. */
  setTournamentBlinds(level) {
    const row = tournamentLevelBlinds({
      ...this.tournament,
      baseSb: Number(this.tournament.baseSb) || this.sb,
      baseBb: Number(this.tournament.baseBb) || this.bb,
    }, level);
    this.sb = row.sb;
    this.bb = row.bb;
    this.ante = row.ante;
    if (row.anteMode) this.anteMode = row.anteMode;
    this.minRaise = row.bb;
  }

  /** Apply a tournament rebuy (immediately between hands, or queued for the next hand). */
  applyTournamentRebuy(playerId, chips, { emit = true } = {}) {
    const seat = this.seatOf(playerId);
    const p = seat?.player;
    if (!p || !this.tournament) return { ok: false, error: 'Player not seated' };
    const add = Math.max(0, Math.floor(Number(chips) || 0));
    if (!add) return { ok: false, error: 'Invalid rebuy amount' };
    if (this.handInProgress()) p.pendingChips = (p.pendingChips || 0) + add;
    else p.stack += add;
    p.rebuysUsed = (p.rebuysUsed || 0) + 1;
    // A paid caller announces it only after the purchase commits, so a failed one is never shown.
    const event = { type: 'tourney_rebuy', seat: seat.index, playerId: p.id, nick: p.nick, chips: add, rebuysUsed: p.rebuysUsed };
    if (emit) this.emit(event);
    return { ok: true, stack: p.stack + (p.pendingChips || 0), rebuysUsed: p.rebuysUsed, ...(emit ? {} : { event }) };
  }

  /** Apply a tournament add-on at the add-on break. */
  applyTournamentAddon(playerId, chips, { emit = true } = {}) {
    const seat = this.seatOf(playerId);
    const p = seat?.player;
    if (!p || !this.tournament) return { ok: false, error: 'Player not seated' };
    if (p.addonTaken) return { ok: false, error: 'Add-on already taken' };
    const add = Math.max(0, Math.floor(Number(chips) || 0));
    if (!add) return { ok: false, error: 'Invalid add-on amount' };
    if (this.handInProgress()) p.pendingChips = (p.pendingChips || 0) + add;
    else p.stack += add;
    p.addonTaken = true;
    const event = { type: 'tourney_addon', seat: seat.index, playerId: p.id, nick: p.nick, chips: add };
    if (emit) this.emit(event);
    return { ok: true, stack: p.stack + (p.pendingChips || 0), ...(emit ? {} : { event }) };
  }

  /** Deploy one N-Stack reserve stack (or all remaining reserves when auto-deploying at late-reg close). */
  applyReserveStack(playerId, chipsPerStack, count = 1) {
    const seat = this.seatOf(playerId);
    const p = seat?.player;
    if (!p || !this.tournament) return { ok: false, error: 'Player not seated' };
    const take = Math.min(Math.max(1, Math.floor(Number(count) || 1)), Math.max(0, Number(p.reserveStacks) || 0));
    if (take <= 0) return { ok: false, error: 'No reserve stacks left' };
    const add = take * Math.max(1, Math.floor(Number(chipsPerStack) || 0));
    p.reserveStacks -= take;
    if (this.handInProgress()) p.pendingChips = (p.pendingChips || 0) + add;
    else p.stack += add;
    this.emit({ type: 'tourney_add_stack', seat: seat.index, playerId: p.id, nick: p.nick, chips: add, stacksAdded: take, reserveStacks: p.reserveStacks });
    return { ok: true, stack: p.stack + (p.pendingChips || 0), reserveStacks: p.reserveStacks };
  }

  tick(now = Date.now()) {
    if (this.financialError) return;
    if (this.flipBurn) {
      if (now >= this.flipBurn.endsAt) this.finishFlipBurn();
      return;
    }
    this.expireReservations(now);
    if (this.runRound && now >= this.runRound.endsAt) this.closeRunRound();
    if (this.tournament) {
      const breakEnd = Math.max(Number(this.tournament.activeBreak?.endAt) || 0, Number(this.tournament.goBreak?.until) || 0);
      const onBreak = breakEnd > now;
      if (this.tournament.adminPaused) {
        // Blind clock remains frozen while an administrator pauses the tournament.
      } else if (onBreak) {
        if (this.tournament._breakPausedAt) {
          const delta = Math.max(0, now - this.tournament._breakPausedAt);
          this.tournament.levelStartedAt = (Number(this.tournament.levelStartedAt) || now) + delta;
        }
        this.tournament._breakPausedAt = now;
      } else {
        this.tournament._breakPausedAt = null;
        // Hand-based level progression (Featured Final Table / AoF Step Shootout)
        const handsPerLevel = Number(this.tournament.levelEveryHands) || 0;
        if (handsPerLevel > 0) {
          const baseHand = Number(this.tournament.levelHandBase) || 0;
          const baseLevel = Math.max(1, Number(this.tournament.levelBase) || 1);
          const nextLevel = clampTournamentLevel(baseLevel + Math.floor(Math.max(0, this.handNo - baseHand) / handsPerLevel), this.tournament);
          if (nextLevel > (Number(this.tournament.level) || 1)) {
            this.tournament.level = nextLevel;
            this.tournament.levelStartedAt = now;
          }
        } else {
          // Flights share one level clock; the first table to tick advances it and
          // each flight applies it between hands.
          syncBlindClock(this.tournament, now);
        }
      }
      if (this.street === 'ended' || this.street === 'idle') this.applyTournamentLevel();
    }
    if (this.street === 'ended' || this.street === 'idle') {
      if (this.nextHandAt && now >= this.nextHandAt) {
        if (this.pendingHandSave && this.saveHand(this.pendingHandSave) === false) return;
        // N-Stack: a lost stack is replaced by the player's next paid reserve stack before anyone
        // is ranked out. Without this a first-hand loss eliminated a player holding two stacks.
        if (this.tournament) for (const seat of this.seats) {
          const p = seat.player;
          if (p && p.stack <= 0 && !(p.pendingChips > 0) && p.reserveStacks > 0)
            this.applyReserveStack(p.id, Number(this.tournament.startingStack) || this.cfg.max_buyin, 1);
        }
        if (this.canClearBusts && this.occupiedSeats().some(s => s.player.stack <= 0) && !this.canClearBusts()) return;
        // Give a fresh bust a reload window before the next deal.
        if (this.openRebuyWindow(now)) return;
        // Apply any purchased rebuy / add-on / reserve-stack chips before bust detection
        // so a player who paid mid-hand cannot be eliminated and lose their chips.
        for (const seat of this.seats) {
          const p = seat.player;
          if (p && p.pendingChips > 0) {
            p.stack += p.pendingChips;
            p.pendingChips = 0;
          }
        }
        // Settle all knockouts before changing the field; failed payouts retry the same draw.
        if (this.elimination) for (const seat of this.seats) {
          if (seat.player && seat.player.stack <= 0) this.payBounty(seat.player, seat.index);
        }
        this.nextHandAt = 0;
        // The hand is fully resolved: nobody is in it any more, so the room
        // may balance or break this table before the next deal.
        this.clearHandFlags();
        // remove busted bots, rebuy bots so the table stays alive
        for (const s of this.seats) {
          if (s.player && s.player.isBot && s.player.stack <= 0 && !this.elimination) {
            s.player.stack = this.cfg.max_buyin;
            if (this.hooks.onMint) this.hooks.onMint(this, 'bot', this.cfg.max_buyin);
          }
        }
        if (this.elimination) {
          const aliveCount = this.occupiedSeats().filter((x) => x.player && x.player.stack > 0).length;
          // Busted seats are cleared inside the loop, so size the field first.
          const field = this.tournamentField();
          let batch = 0;
          const bustedSeats = this.occupiedSeats().filter(s => s.player.stack <= 0);
          if (!this.tournament?.managed && bustedSeats.length > 1) {
            // Best finish is assigned first. Match the room's equal-stack button rule.
            const order = seat => (seat.index - this.button - 1 + this.seats.length) % this.seats.length;
            bustedSeats.sort((a, b) => (this.handStartStack[b.player.id] || 0) - (this.handStartStack[a.player.id] || 0)
              || order(a) - order(b));
          }
          for (const s of bustedSeats) {
            if (s.player && s.player.stack <= 0) {
              const busted = s.player;
              let finishPlace;
              if (this.tournament && !this.tournament.managed) {
                // Single-table events rank and pay out inside this table; a
                // multi-table event ranks the whole field in its room instead.
                const alive = aliveCount;
                const place = alive + 1 + batch;
                finishPlace = place;
                batch++;
                const payouts = this.tournamentPayouts(field);
                const payout = payoutFor(payouts, place);
                this.finished.push({ nick: busted.nick, id: busted.id, place, payout });
                if (this.hooks.onTournamentPayout) this.hooks.onTournamentPayout(this, { id: busted.id, nick: busted.nick, place, payout, ticket: ticketFor(payouts, place) });
              } else if (this.spin) {
                this.recordSpinFinish(busted, aliveCount + 1 + batch);
                batch++;
              }
              try { if (this.hooks.onSeatBusted) this.hooks.onSeatBusted(this, busted); } catch (e) { console.error('seat busted hook', e); }
              if (this.tournament && this.hooks.onTournamentBust) this.hooks.onTournamentBust(this, { id: busted.id, nick: busted.nick, place: finishPlace });
              s.player = null;
              this.emit({ type: 'stand', seat: s.index });
            }
          }
        }
        this.prepareDeal();
        const alive = this.occupiedSeats().filter((s) => s.player && s.player.stack > 0);
        this.releaseWaitersIfShort();
        if (this.readySeats().length >= 2) this.startHand(now);
        else if (this.tournament && alive.length === 1 && this.handNo > 0) this.awardTournamentWinner();
        else if (this.spin && alive.length === 1 && this.handNo > 0) this.awardSpinWinner();
      } else if (this.waitingForRound && !this.nextHandAt) this.maybeStart();
      return;
    }
    if (this.straddleRound) {
      if (now >= this.straddleRound.endsAt) this.closeStraddleRound();
      return;
    }
    // Self-heal: a live hand must always have someone to act.
    if (!this.actor) { this.progress(this.button); return; }
    const seat = this.seatOf(this.actor);
    if (!seat || !seat.player) { this.actor = null; this.progress(this.button); return; }
    const p = seat.player;
    if (p.sittingOut) {
      this.act(p.id, this.toCall(p) > 0 ? 'fold' : 'check', 0, { auto: true });
      return;
    }
    if (p.isBot) {
      if (now >= this.botActAt) this.botAct(p);
      return;
    }
    if (now >= this.actionEndsAt) {
      // Featured final table: a spent chess clock leaves the normal action time for this action.
      if (this.chessClockExpired(p)) return;
      // Facing a bet, the clock spends one Time Bank Card before folding (automatic time bank),
      // once per turn.
      if (this.toCall(p) > 0 && p.autoTimeBankTurn !== this.turnNo && this.useTimeBank(p.id).ok) {
        p.autoTimeBankTurn = this.turnNo;
        return;
      }
      // A timeout sits the player out so an absent player cannot stall the table.
      p.missedTurns = (p.missedTurns || 0) + 1;
      if (p.missedTurns >= MAX_MISSED_TURNS && !p.sittingOut) {
        p.sittingOut = true;
        this.emit({ type: 'sit_out', seat: seat.index, playerId: p.id, reason: 'timeout' });
      }
      this.act(p.id, this.toCall(p) > 0 ? 'fold' : 'check', 0, { auto: true });
    }
  }

  /** The players who won a busted player's last pot and covered the whole all-in; null when no pot decides it. */
  knockoutWinners(busted) {
    const pot = this.bountyPots?.findLast(pot => pot.eligible.includes(busted.id));
    if (!pot) return null;
    return pot.winners.filter(w => w.id !== busted.id && w.invested - (this.bbAnte?.id === w.id ? this.bbAnte.amount : 0) >= this.wager(busted));
  }

  /**
   * Whether a knockout here is settled in the event's own bounty ledger, which splits it by what
   * each winner took from the pot. A funded GG Mystery envelope and an Ocean KO are paid by the
   * table instead.
   */
  settlesBountiesInLedger() {
    const t = this.tournament;
    return typeof t?.settleBounty === 'function' && !(this.mystery && t.mysteryFunded) && this.bountyVariant !== 'ocean_ko';
  }

  /**
   * Whether a knockout can be settled from a saved list of its winners after a restart without
   * paying anyone twice. True for an event that settles in its own ledger: the ledger marks the
   * busted player in the step that pays, and skips a knockout it has paid. True for the GG bounty
   * formats, where settling again is harmless: a progressive knockout's cash is skipped when it
   * is already in the ledger, an Ocean KO keeps its saved drawn total, and a funded Mystery
   * envelope is saved with the room in one step. Not for a tier drawn at random each time, nor
   * for an older format: those are as before.
   */
  savesKnockoutWinners() {
    if (this.settlesBountiesInLedger()) return true;
    const t = this.tournament;
    if (t?.payoutCurve !== 'gg' || t.mysteryBattle) return false;
    return !this.mystery || !!t.mysteryFunded;
  }

  /**
   * Knockouts the post-hand tick has still to settle, each with the players who won it. For an
   * event that settles in its own ledger also what each took from the pot (the ledger's weights)
   * and the busted player's stake in that ledger, which names the entry that was knocked out.
   * The pots that decide a bounty live only in memory, so a room saved before that tick saves
   * this list: after a restart the knockout is still paid to the players who won it.
   */
  pendingKnockouts() {
    if (!this.elimination || this.handInProgress() || !(this.mystery || this.tournament?.mode === 'BOUNTY') || !this.savesKnockoutWinners()) return [];
    const weighted = this.settlesBountiesInLedger();
    const waiting = [];
    for (const seat of this.occupiedSeats()) {
      const p = seat.player;
      // Chips on the way in mean the player is not out; an award means the table is paying the
      // knockout. The ledger keeps no award: its tick clears the seat as soon as it has paid.
      if (p.stack > 0 || p.pendingChips > 0 || p.reserveStacks > 0 || this.bountyAwards.has(p.id)) continue;
      const fromPots = this.knockoutWinners(p);
      const kept = fromPots?.length
        ? { winners: fromPots.map(w => w.id), ...(weighted ? this.ledgerKnockoutDetails(p, fromPots) : {}) }
        : this.restoredKnockouts?.get(p.id);
      if (kept?.winners?.length) waiting.push({ id: p.id, ...kept, winners: [...kept.winners], ...(kept.amounts ? { amounts: [...kept.amounts] } : {}) });
    }
    return waiting;
  }

  /** What the event's own ledger needs to settle a knockout later: the pot shares and the busted player's stake. */
  ledgerKnockoutDetails(busted, winners) {
    const stake = this.tournament.bountyStakeOf?.(busted.id);
    return { amounts: winners.map(w => w.amount), ...(Number.isSafeInteger(stake) ? { stake } : {}) };
  }

  /**
   * Take in the list a room saved with pendingKnockouts(). Pot shares are kept only when there is
   * one whole number of chips for each winner; without them a ledger knockout is not settled
   * from the list.
   */
  restoreKnockouts(saved) {
    const kept = (Array.isArray(saved) ? saved : [])
      .filter(k => Array.isArray(k?.winners) && k.winners.length)
      .map(k => [k.id, {
        winners: [...k.winners],
        ...(Array.isArray(k.amounts) && k.amounts.length === k.winners.length && k.amounts.every(n => Number.isSafeInteger(n) && n >= 0)
          ? { amounts: [...k.amounts] } : {}),
        ...(Number.isSafeInteger(k.stake) ? { stake: k.stake } : {}),
      }]);
    this.restoredKnockouts = kept.length ? new Map(kept) : null;
  }

  /** The saved winners of a knockout, as the players now seated here; null unless all of them are. */
  keptKnockoutWinners(busted) {
    const ids = this.restoredKnockouts?.get(busted.id)?.winners;
    if (!ids?.length) return null;
    const winners = ids.map(id => this.seatOf(id)?.player);
    return winners.every(Boolean) ? winners : null;
  }

  /**
   * The saved winners of a knockout for the event's own ledger, each with what they took from
   * the pot; null when the pot shares were not saved. The ledger pays by player id, so a winner
   * need not be seated here. Null too when the busted player's stake has changed since: they
   * have bought back in, the saved knockout was of their earlier entry and is already paid.
   */
  keptLedgerWinners(busted) {
    const kept = this.restoredKnockouts?.get(busted.id);
    if (!kept?.amounts) return null;
    if (kept.stake !== undefined && this.tournament.bountyStakeOf?.(busted.id) !== kept.stake) return null;
    return kept.winners.map((id, index) => ({ id, nick: this.seatOf(id)?.player?.nick, amount: kept.amounts[index] }));
  }

  /** A GG-curve knockout whose bounty is fixed: paid whole on each knockout, never added to a head. */
  isFixedGgKnockout() {
    return this.tournament?.payoutCurve === 'gg' && !this.progressiveBounty && !this.mystery && this.bountyVariant === 'standard'
      && !this.tournament?.mysteryBattle && Number(this.bounty) > 0;
  }

  /** Whether a knockout at this table pays a bounty at all: fixed, progressive, ledger or Mystery. */
  paysBounties() {
    const fundedMystery = !!(this.mystery && this.tournament?.mysteryFunded);
    return (this.bounty > 0 || fundedMystery) && (this.mystery || this.tournament?.mode === 'BOUNTY');
  }

  /**
   * A busted player whose knockout the post-hand tick has still to pay. That tick finds the
   * knockout by its seat, so a seat cleared before it takes the knockout along: the winner is
   * never paid and the bounty waits for the champion.
   */
  owesKnockout(playerId) {
    const p = this.seatOf(playerId)?.player;
    if (!p || !this.elimination || this.handInProgress() || !(this.nextHandAt > 0)) return false;
    // Chips on the way in mean the player is not out.
    if (p.stack > 0 || p.pendingChips > 0 || p.reserveStacks > 0) return false;
    return this.paysBounties();
  }

  /** Ocean KO: the funded bounty money no knockout has paid out or carried onto a head yet. */
  oceanKoReserve() {
    return Math.floor(Number(this.tournament?.oceanKoReserve) || 0);
  }

  /**
   * Ocean KO: the champion's own bounty takes in the reserve, so the event pays out exactly the
   * bounty pool its entries funded. Returns what was moved onto the head.
   */
  claimOceanKoReserve(player) {
    const reserve = this.oceanKoReserve();
    if (this.bountyVariant !== 'ocean_ko' || !player || reserve === 0) return 0;
    player.bounty = Math.max(0, integerBounty(player.bounty) + reserve);
    this.tournament.oceanKoReserve = 0;
    return reserve;
  }

  payBounty(busted, seat) {
    const hasFundedMystery = !!(this.mystery && this.tournament?.mysteryFunded);
    if (!this.paysBounties()) return;
    // G9: Funded Mystery Bounty only awards envelopes once ITM / Final Phase is reached.
    if (hasFundedMystery && !this.tournament?.mysteryItmUnlocked) return;
    // Settled already: a tick that is run again must not look for the knockout's winners anew.
    if (this.bountyAwards.get(busted.id)?.paid) return;
    const pot = this.bountyPots?.findLast(pot => pot.eligible.includes(busted.id));
    const inLedger = this.settlesBountiesInLedger();
    // A room restored after the showdown has no pots; it may have saved who won the knockout.
    const keptWinners = pot || !this.savesKnockoutWinners() ? null
      : inLedger ? this.keptLedgerWinners(busted) : this.keptKnockoutWinners(busted);
    if (!pot && !keptWinners) {
      // No pot decides this knockout and its winners were not saved (or have left the table):
      // the pots live only in memory. The room keeps what is still owed for the champion.
      const fixedKnockout = this.isFixedGgKnockout();
      if ((this.progressiveBounty || fixedKnockout) && this.tournament?.payoutCurve === 'gg' && !busted.bountyUnattributed) {
        busted.bountyUnattributed = true;
        const head = fixedKnockout ? this.bounty : integerBounty(busted.bounty, this.bounty);
        this.hooks.onUnattributedBounty?.(this, { bustedId: busted.id, head });
      }
      return;
    }
    let award = this.bountyAwards.get(busted.id);
    if (!award) {
      const winners = keptWinners || this.knockoutWinners(busted);
      if (!winners.length) throw new Error('Bounty has no covering pot winner');
      if (inLedger) {
        const shares = this.tournament.settleBounty(busted.id, winners,
          (this.mystery && this.tournament.mysteryPhase?.(busted.id)) || {});
        this.restoredKnockouts?.delete(busted.id);
        for (const share of shares || []) this.emit({ type:'bounty', seat, ...share, bustedNick:busted.nick,
          mystery:this.mystery, chipEconomy:!!this.cfg.chip_economy, ...(this.cfg.ruleset==='play_holdem_pko' ? {playChips:true} : {}) });
        return;
      }
      let amount = 0;
      let oceanMult = null;
      let oceanReserveChange = null;
      let pko = null;
      if (hasFundedMystery) {
        const draw = drawMysteryEnvelope(this.tournament.mysteryPool);
        this.tournament.mysteryPool = draw.state;
        amount = draw.amount;
        if (amount <= 0) return;
      } else if (this.bountyVariant === 'ocean_ko') {
        const baseBounty = integerBounty(busted.bounty, this.bounty);
        // Drawn once: a knockout settled again after a restart keeps the total that was saved
        // with its first payment. A fresh draw paid the carried half of a different total.
        const drawnTotal = Number(this.hooks.drawnBountyTotal?.(this, { bustedId: busted.id }));
        // Paid from the funded pool: at most the busted head plus the shared reserve.
        const ocean = oceanKoSettle({ head: baseBounty, reserve: this.oceanKoReserve(), winnersCount: winners.length, drawnTotal });
        oceanReserveChange = baseBounty - ocean.amount;
        // Taken from the reserve with the draw, so a knockout on another table cannot spend it too.
        this.tournament.oceanKoReserve = ocean.reserve;
        oceanMult = ocean.multiplier;
        amount = ocean.amount;
        pko = ocean;
      } else {
        // Only honor fixed/tier payouts for already-started organizer escrow contracts or explicit GG/Mystery Battle formats.
        if (!this.tournament.legacyBounties && !this.tournament.mysteryBattle && this.tournament.payoutCurve !== 'gg') return;
        const amounts = this.mystery ? mysteryBountyAmounts(this.bounty) : [this.bounty];
        amount = this.mystery ? amounts[this.mysteryTier(amounts.length)] : (this.progressiveBounty ? integerBounty(busted.bounty, this.bounty) : this.bounty);
        pko = this.progressiveBounty ? progressivePayout(amount, winners.length) : null;
      }
      // A big envelope: four or more of the pool's smallest (funded), or the 5x and 10x tiers.
      const bigPrize = !!this.mystery && (hasFundedMystery
        ? isBigMysteryEnvelope(amount, this.tournament.mysteryPool)
        : amount >= BIG_MYSTERY_ENVELOPE_MULTIPLE * (Number(this.bounty) || Infinity));
      award = { bustedId: busted.id, bustedNick: busted.nick, amount, mystery: this.mystery, bigPrize,
        progressive: this.progressiveBounty,
        ...(oceanMult != null ? { multiplier: oceanMult, oceanKo: true, oceanReserveChange } : {}),
        ...(hasFundedMystery ? { mysterySummary: mysteryPoolSummary(this.tournament.mysteryPool) } : {}),
        cashAmount: pko?.cashAmount ?? amount,
        carryAmount: pko?.carryAmount ?? 0,
        shares: winners.map((w, index) => ({ winnerId: w.id, winnerNick: w.nick,
          amount: pko ? pko.cashShares[index] : Math.floor(amount / winners.length) + (index < amount % winners.length ? 1 : 0),
          bountyAdd: pko ? pko.bountyAdds[index] : 0 })) };
      this.bountyAwards.set(busted.id, award);
    }
    if (award.paid) return;
    // G8 ITM-only bounty variant: accumulate until ITM unlock instead of immediate wallet credit.
    if (this.bountyVariant === 'itm_only' && !this.tournament?.bountyItmUnlocked) {
      award.paid = true;
      for (const share of award.shares) {
        const winner = this.seatOf(share.winnerId)?.player;
        if (winner) winner.pendingBounty = (winner.pendingBounty || 0) + share.amount;
      }
      return;
    }
    // A funded Mystery envelope whose payout failed was put back into the pool. The retry takes
    // the same one out again; if another knockout drew it meanwhile, this one is drawn afresh.
    if (award.envelopeReturned) {
      const taken = takeMysteryEnvelope(this.tournament.mysteryPool, award.amount);
      if (!taken) { this.bountyAwards.delete(busted.id); return this.payBounty(busted, seat); }
      this.tournament.mysteryPool = taken;
      award.envelopeReturned = false;
    }
    // An Ocean KO whose payout failed gave back what it took from the reserve. The retry takes it
    // again; if another knockout spent that reserve meanwhile, this one is drawn afresh.
    if (award.oceanReserveReturned) {
      const reserve = this.oceanKoReserve() + award.oceanReserveChange;
      if (reserve < 0) { this.bountyAwards.delete(busted.id); return this.payBounty(busted, seat); }
      this.tournament.oceanKoReserve = reserve;
      award.oceanReserveReturned = false;
    }
    try {
      this.hooks.onBounty?.(this, award);
    } catch (error) {
      // Unpaid: until the retry succeeds the envelope is back in the pool. Left out, a room saved
      // in the meantime recorded it as drawn although nobody had been paid, and it was lost.
      if (award.mysterySummary) {
        this.tournament.mysteryPool = returnMysteryEnvelope(this.tournament.mysteryPool, award.amount);
        award.envelopeReturned = true;
      }
      if (award.oceanReserveChange != null) {
        this.tournament.oceanKoReserve = this.oceanKoReserve() - award.oceanReserveChange;
        award.oceanReserveReturned = true;
      }
      throw error;
    }
    award.paid = true;
    this.restoredKnockouts?.delete(busted.id);
    if (award.progressive) for (const share of award.shares) {
      const winner = this.seatOf(share.winnerId)?.player;
      if (winner) winner.bounty = integerBounty(winner.bounty) + share.bountyAdd;
    }
    for (const share of award.shares) if (share.amount > 0) {
      this.emit({ type: 'bounty', seat, ...share, bustedNick: busted.nick, mystery: award.mystery, bigPrize: award.bigPrize,
        ...(award.multiplier != null ? { multiplier: award.multiplier } : {}),
        ...(award.mysterySummary ? { mysteryRemaining: award.mysterySummary.remainingCount, highestRemaining: award.mysterySummary.highestRemaining } : {}),
        chipEconomy: !!this.cfg.chip_economy, ...((award.playChips||this.progressiveBounty) ? { playChips:true } : {}) });
    }
  }

  botAct(p) {
    const seat = this.seatOf(p.id);
    if (!seat) return;
    const call = this.toCall(p);
    const pot = this.pot + this.totalBets();
    const opponents = this.activePlayers().filter((s) => !s.player.folded && s.player.id !== p.id).length;
    let equity = 0.5;
    try {
      if (this.omaha) {
        equity = estimateEquity(p.cards, this.board, Math.max(1, opponents), false, this.botIterations || OMAHA_EQUITY_ITERATIONS, true);
      } else {
        equity = estimateEquity(p.cards, this.board, Math.max(1, opponents), this.shortDeck, this.botIterations || 180);
      }
    } catch { equity = 0.45; }
    const spot = spotKey({ game: this.omaha ? 'omaha' : this.shortDeck ? 'short' : 'holdem', street: this.street, opponents });
    // Learned from showdowns after a bet, so it corrects only a bot that faces one.
    const learned = call > 0 && !this.aof ? this.hooks.botLearning?.correction(spot) || 0 : 0;
    const chance = Math.max(0, Math.min(1, equity + learned));
    const move = decideBotMove({
      equity: chance, call, pot, bb: this.bb, minRaise: this.minRaise, currentBet: this.currentBet, bet: p.bet, stack: p.stack,
      aggression: 0.55 + ((p.nick.length * 7) % 30) / 100, // stable personality
      rnd: Math.random(), aof: this.aof,
    });
    // Recorded before acting: the last call or fold ends the hand inside act().
    const before = this.botHand;
    if (before) {
      const note = moveNote({ seat: seat.index, nick: p.nick, street: this.street, move, equity: chance, learned, call, pot });
      const stays = call > 0 && move.action !== 'fold' && !this.aof;
      this.botHand = { ...before, notes: withNote(before.notes, note), calls: stays ? [...before.calls, { seat: seat.index, spot, expected: equity }] : before.calls };
    }
    const res = this.act(p.id, move.action, move.amount);
    if (!res.ok) {
      // fallback to a legal action, which these numbers did not choose: it is not explained
      this.botHand = before;
      this.act(p.id, call > 0 ? 'fold' : 'check');
    }
  }

  /** Bots compare their estimates with this showdown. A hand with a person in it teaches nothing. */
  learnFromHand(result) {
    const hand = this.botHand;
    if (!hand?.botsOnly || !this.hooks.botLearning || this.cfg.chip_economy || this.cfg.private) return;
    const players = this.seats.filter((s) => s.player?.inHand).map((s) => ({ seat: s.index, totalBet: s.player.totalBet, winAmount: s.player.winAmount }));
    for (const lesson of showdownLessons(hand.calls, result, players)) this.hooks.botLearning.record(lesson.spot, lesson.expected, lesson.won);
  }

  /* ------------------------------ serialization ------------------------------ */

  /** One seat as `viewerId` sees it; null is a watcher, who never sees a hidden card. */
  seatView(s, viewerId, now) {
    if (!s.player) {
      const r = this.reservations.get(s.index);
      if (r && r.until > now) {
        const mine = viewerId != null && r.playerId === viewerId;
        return { seat: s.index, empty: true, reserved: true, mine, ...(mine ? { reservedUntil: r.until } : {}) };
      }
      if (this.holds.has(s.index) && this.holds.get(s.index) !== viewerId) {
        return { seat: s.index, empty: true, reserved: true, mine: false };
      }
      return { seat: s.index, empty: true };
    }
    const p = s.player;
    const mine = viewerId != null && p.id === viewerId;
    return {
      seat: s.index,
      id: p.id,
      nick: p.nick,
      avatar: p.avatar,
      ...(this.tournament?.mode === 'BOUNTY' && this.tournament.bountyOf ? {bounty:this.tournament.bountyOf(p.id)} : {}),
      stack: p.stack,
      bet: p.bet,
      totalBet: p.totalBet,
      folded: p.folded,
      allIn: p.allIn,
      inHand: p.inHand,
      sittingOut: p.sittingOut,
      isBot: p.isBot,
      isMe: mine,
      reveal: p.reveal || mine,
      shown: p.reveal ? p.cards.map((_, i) => i) : (p.shown || []),
      cards: (p.reveal || mine)
        ? p.cards.map(cardStr)
        // A live hand, or a folded one with a card shown after the hand: only shown cards go out.
        : ((p.inHand && !p.folded) || (p.shown || []).length
          ? p.cards.map((c, i) => ((p.shown || []).includes(i) ? cardStr(c) : '??'))
          : []),
      lastAction: p.lastAction,
      winAmount: p.winAmount,
      disconnected: p.disconnected,
      country: p.country || '',
      sitOutNext: !!p.sitOutNextHand,
      showAtEnd: mine ? (p.showAtEnd || []) : undefined,
      runItAsk: mine ? p.runItAsk !== false : undefined,
      runPref: mine ? (p.runPref ?? null) : undefined,
      timeBank: p.timeBank,
      timeBankCards: p.timeBankCards ?? 0,
      ...(this.onChessClock(p) ? { chessClockMs: p.chessClockMs } : {}),
      ...(this.progressiveBounty ? { bounty: integerBounty(p.bounty, this.bounty) } : {}),
      ...(p.reserveStacks > 0 ? { reserveStacks: p.reserveStacks } : {}),
      ...(mine ? { autoStraddle: !!p.autoStraddle, sitOutEndsAt: p.kickOutAt || 0, waitForBlinds: !!p.waitForBlinds, waitingForBigBlind: this.waitsForBigBlind(p), leaveAfterHand: !!p.leaveAfterHand, sitOutNextBigBlind: !!p.sitOutNextBigBlind, sitOutAll: !!p.sitOutAll, pendingTopUp: p.pendingTopUp || 0, topUpVersion: p.topUpVersion || 0, autoReduceBB: p.autoReduceBB || 0, rebuysUsed: p.rebuysUsed || 0, pendingChips: p.pendingChips || 0, rebuyOfferUntil: p.rebuyPrompted && p.stack <= 0 ? (p.rebuyOfferUntil || 0) : 0, addonTaken: !!p.addonTaken, reserveStacks: p.reserveStacks || 0 } : {}),
    };
  }

  /**
   * What only this viewer sees: a few fields and their own seat. Anything in the snapshot that
   * depends on the viewer belongs here, because sharedSnapshot() goes to everyone at the table.
   */
  ownSnapshot(viewerId, now = Date.now()) {
    const own = { maxRaiseTo: this.maxRaiseToFor(viewerId), raiseLocked: this.raiseLockedFor(viewerId),
      straddleAsk: this.straddleAskFor(viewerId), runAsk: this.runAskFor(viewerId), quickFold: null, flipBurn: null };
    const seats = {};
    if (viewerId == null) return { own, seats };
    if (this.rush) own.quickFold = this.quickFoldState(viewerId);
    own.flipBurn = this.flipBurn && this.seatOf(viewerId)?.player.flipBurnIndex == null && this.seatOf(viewerId)?.player.cards.length === 3 ? this.flipBurn : null;
    for (const s of this.seats) {
      const holder = s.player ? s.player.id : (this.reservations.get(s.index)?.playerId ?? this.holds.get(s.index));
      if (holder === viewerId) seats[s.index] = this.seatView(s, viewerId, now);
    }
    return { own, seats };
  }

  /** The whole table as one viewer sees it. */
  snapshotFor(viewerId = null) {
    const state = this.sharedSnapshot();
    if (viewerId == null) return state;
    const { own, seats } = this.ownSnapshot(viewerId, state.now);
    Object.assign(state, own);
    for (const index in seats) state.players[index] = seats[index];
    return state;
  }

  /** The table as a watcher sees it: safe to send to everyone. */
  sharedSnapshot() {
    const now = Date.now();
    const timing = this.tournament && levelTiming(this.tournament, this.handNo);
    const rest = this.tournament && breakState(this.tournament, now);
    const breakUntil = this.tournament && Math.max(Number(this.tournament.goBreak?.until) || 0,
      Number(this.tournament.activeBreak?.endAt) || 0, rest.breakEndsAt || 0);
    const spinTerms = this.spin && this.cfg.chip_economy
      ? this.spinOutcome || this.hooks.spinOutcome?.(this) || organizerSpinOutcome(Number(this.cfg.min_buyin), this.cfg.rakePercent ?? 5) : null;
    return {
      id: this.cfg.id,
      tableEpoch: this.tableEpoch,
      handId: this.handId || null,
      tableVersion: this.tableVersion,
      name: this.cfg.name,
      game: this.game,
      sb: this.sb,
      bb: this.bb,
      ante: this.ante,
      seats: this.cfg.seats,
      minBuyin: this.cfg.min_buyin,
      maxBuyin: this.cfg.max_buyin,
      ownerId: this.cfg.owner_id || null,
      walletKind: this.cfg.chip_economy ? 'organizer_chips' : 'play_money',
      organizerId: this.cfg.chip_economy ? this.cfg.owner_id : null,
      private: !!this.cfg.private,
      bombPot: !!this.bomb,
      button: this.button,
      sbSeat: this.sbSeat,
      bbSeat: this.bbSeat,
      handNo: this.handNo,
      turnNo: this.turnNo,
      street: this.street,
      board: this.board.map(cardStr),
      pot: this.pot + this.totalBets(),
      collectedPot: this.pot,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      potLimit: this.potLimit,
      allInOrFold: this.aof,
      maxRaiseTo: this.maxRaiseToFor(null),
      raiseLocked: this.raiseLockedFor(null),
      rake: this.rake,
      ...(!this.tournament && !this.spin ? { rakePercent: this.rakePercent, rakeCap: this.rakeCap, rakeBurned: true } : {}),
      actionTimeMs: this.actionTimeMs,
      actor: this.actor,
      actionEndsAt: this.actionEndsAt,
      timeBankUsed: [...this.timeBankUsed],
      chessClock: this.chessClockTurn ? { playerId: this.chessClockTurn.playerId, startedAt: this.chessClockTurn.startedAt } : null,
      pots: this.livePots(),
      now,
      botActAt: this.botActAt,
      result: this.result,
      // Why each bot moved as it did: numbers only, and only once the hand is over.
      ...(this.street === 'ended' && this.botHand?.notes.length ? { botNotes: this.botHand.notes } : {}),
      allInEquity: this.allInEquity,
      players: this.seats.map((s) => this.seatView(s, null, now)),
      log: this.log.slice(-40),
      lastAction: this.lastAction,
      canStart: this.street === 'idle',
      spin: this.spin ? {
        ...(spinTerms ? { payoutModel: spinTerms.payoutModel, rakePercent: spinTerms.rakePercent, rakeAmount: spinTerms.rakeAmount, entryTotal: spinTerms.entryTotal } : {}),
        multiplier: this.spinMultiplier, prize: this.spinPrize, buyIn: Number(this.cfg.min_buyin),
        startingChips: this.spinStartingChips,
        chipUnit: this.spinProduct ? 1 : 100,
        payouts: this.spinPayouts, finished: this.finished, winner: this.spinWinner,
        blindLevel: this.spinLevel || null,
        smallBlind: this.spinLevel ? this.sb : null,
        bigBlind: this.spinLevel ? this.bb : null,
      } : null,
      straddle: this.straddle,
      straddleAsk: this.straddleAskFor(null),
      quickFold: null,
      flipBurn: null,
      flipStage: this.tournament?.mode === 'FLIP' ? (this.flip ? 'Flip' : 'Go') : null,
      runAsk: this.runAskFor(null),
      runRoundEndsAt: this.runRound?.endsAt ?? null,
      runItOffered: this.offersRunIt(),
      boards: this.boards?.length ? this.boards.map((b) => b.map(cardStr)) : null,
      tournament: this.tournament ? {
        ...timing,
        ...rest,
        breakUntil: breakUntil || null,
        nextBreakAt: breakUntil > now ? null : (this.tournament.nextBreakAt ?? rest.nextBreakAt),
        id: this.cfg.tournamentId || null,
        goDealAvailable:!!this.tournament.flipGoFinal && this.cfg.seats===9,
        dealAvailable: !!this.tournament.dealAvailable,
        deal: this.tournament.dealState || null,
        mysteryBattleStage:this.tournament.mysteryBattle?(this.tournament.mysteryBattleStage||'rush'):undefined,
        name: this.cfg.name,
        prizePool: this.tournament.prizePool,
        wholeChips: hasWholeChips({ ...this.cfg, payout_curve: this.tournament.payoutCurve }),
        level: this.tournament.level || 1,
        clockBlinds: this.tournament.flipGoLevels ? tournamentLevelBlinds(this.tournament, this.tournament.level) : undefined,
        mode: this.tournament.mode || 'STANDARD',
        anteMode: this.anteMode || 'all',
        bounty: this.tournament.bounty || 0,
        bountyVariant: this.bountyVariant !== 'standard' ? this.bountyVariant : undefined,
        progressiveBounty: this.progressiveBounty,
        mysteryPool: this.tournament.mysteryPool ? mysteryPoolSummary(this.tournament.mysteryPool) : undefined,
        mysteryItmUnlocked: this.tournament.mysteryFunded ? !!this.tournament.mysteryItmUnlocked : undefined,
        handForHand: !!this.tournament.handForHand,
        handForHandReason: this.tournament.handForHand ? (this.tournament.handForHandReason || 'bubble') : null,
        bubbleLeft: this.tournament.bubbleLeft ?? null,
        reentryMax: this.tournament.reentryMax ?? 0,
        rebuyOpen: !!this.tournament.rebuyOpen,
        rebuyCost: this.tournament.rebuyCost ?? 0,
        rebuyChips: this.tournament.rebuyChips ?? 0,
        rebuyMax: this.tournament.rebuyMax ?? 0,
        reloadVia: this.tournament.reloadVia || 'socket',
        reloadCurrency: this.tournament.reloadCurrency || null,
        addonOpen: this.tournament.reloadVia === 'socket'
          ? Number(this.tournament.addonBreakUntil) > Date.now() : !!this.tournament.addonOpen,
        addonUntil: this.tournament.reloadVia === 'socket' ? this.tournament.addonBreakUntil : undefined,
        addonCost: this.tournament.reloadVia === 'socket' ? 0 : this.tournament.addonCost ?? 0,
        addonFee: this.tournament.addonFee ?? this.tournament.addon_fee ?? 0,
        addonChips: this.tournament.addonChips ?? this.tournament.addon_chips ?? 0,
        nStacks: this.tournament.nStacks ?? 1,
        startingStack: this.tournament.startingStack ?? this.cfg.max_buyin ?? 10000,
        shootoutRound: this.tournament.shootoutRound ?? null,
        fft: this.tournament.fft || null,
        ticket: this.tournament.ticket || '',
        winner: this.tournament.winner || null,
        nextBlindAt: !timing.handsToNextLevel && this.levelStartedAt
          ? levelDeadline(this.tournament, this.tournament.levelStartedAt, Number(this.tournament.blindEvery || 10) * 60000) : null,
        anteMode: this.tournament.anteMode,
        managed: !!this.tournament.managed,
        tableIndex: Number(this.cfg.flightIndex) || 1,
        tables: Number(this.cfg.flightCount) || 1,
        handForHand: !!this.tournament.handForHand,
        handForHandReason: this.tournament.handForHand ? (this.tournament.handForHandReason || 'bubble') : null,
        playersLeft: this.tournament.playersLeft ?? null,
        registrationClosesAt: this.tournament.registrationClosesAt ?? null,
        chipLeaders: this.tournament.chipLeaders ?? null,
        buyin: this.tournament.buyin ?? null,
        fee: this.tournament.fee ?? null,
        payouts: this.tournamentPayouts(),
        ...(this.tournament.flipGoFinal ? goPayoutStatus(this.tournament.goAwards, this.tournament.playersLeft) : null),
      } : null,
    };
  }

  /** True once the bet has not grown by a full raise since this player last acted (short all-in rule). */
  isRaiseLocked(p) {
    return !!p.acted && this.currentBet - (p.actedAtBet ?? 0) < this.minRaise;
  }

  raiseLockedFor(viewerId) {
    const seat = viewerId != null ? this.seatOf(viewerId) : null;
    if (!seat || !seat.player.inHand || seat.player.folded || seat.player.allIn) return false;
    return this.isRaiseLocked(seat.player);
  }

  maxRaiseToFor(viewerId) {
    const seat = viewerId != null ? this.seatOf(viewerId) : null;
    if (!seat) return 0;
    const p = seat.player;
    return this.potLimit ? this.potLimitMax(p) : p.bet + p.stack;
  }

  emit(evt) {
    if (this.financialError) return;
    if (evt.type === 'win' && this.hooks.beforeSettlement) {
      try { this.hooks.beforeSettlement(this, evt); } catch (error) {
        this.financialError = 'Chip reconciliation required';
        this.actor = null; this.nextHandAt = 0;
        throw error;
      }
    }
    evt.tableId = this.cfg.id;
    this.tableVersion += 1;
    evt.seq = ++this.messageSeq;
    evt.tableEpoch = this.tableEpoch;
    evt.tableVersion = this.tableVersion;
    evt.at = Date.now();
    if (evt.type === 'win') { this.lastResult = evt; this.learnFromHand(evt); }
    for (const fn of this.listeners) {
      try { fn(evt); } catch { /* noop */ }
    }
    if (this.hooks.onEvent) {
      try { this.hooks.onEvent(this, evt); } catch { /* noop */ }
    }
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}
