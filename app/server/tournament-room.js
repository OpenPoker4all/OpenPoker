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
import { resumeLevelStart, syncBlindClock } from './tournament-clock.js';

export const MAX_FLIGHTS = 24;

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
    this.maxTables = maxTables;
    this.tournament = tournament || {};
    this.ops = ops;
    this.tournament.managed = true;
    this.flights = []; // [{ index, id }] ascending by index
    this.finished = []; // busted players, newest last: { id, nick, place, payout }
    this.winner = null;
    this.roundDue = null; // null outside the bubble; otherwise flights still owed a deal
  }

  /* ------------------------------ inventory ------------------------------ */

  flightIndexOf(tableId) {
    return this.flights.find((f) => f.id === tableId)?.index ?? null;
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
      // A shutdown voids a live hand: only its flight must replay this round.
      roundDue: this.roundDue && [...new Set([...this.roundDue, ...this.flights
        .filter(f => this.ops.table(f.id)?.handInProgress()).map(f => f.id)])],
      savedAt: Date.now(),
      level: Number(this.tournament.level) || 1,
      levelStartedAt: Number(this.tournament.levelStartedAt) || null,
      entrants: this.tournament.entrants ?? null,
      ticketValue: this.tournament.ticketValue ?? null,
      winner: this.winner,
      finished: this.finished.map((record) => ({ ...record })),
      flights: this.flightState().map((flight) => {
        const table = this.ops.table(flight.id);
        return {
          index: flight.index,
          id: flight.id,
          button: voidLiveHands && table?.handInProgress() ? table.handStartButton : table?.button,
          handStartStack: table?.handStartStack,
          players: flight.players.map((p) => ({
            id: p.id, nick: p.nick, avatar: p.avatar, stack: voidLiveHands && p.startStack != null ? p.startStack : p.stack,
            seat: p.seat, away: p.away, sittingOut: p.sittingOut, isBot: p.isBot,
          })),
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
    const level = Math.max(1, Number(snapshot.level) || 1);
    this.tournament.level = level;
    this.tournament.levelStartedAt = resumedLevelStart(this.tournament, snapshot, now);
    if (snapshot.entrants != null) this.tournament.entrants = snapshot.entrants;
    // A satellite keeps the seat value it started with, even if the target event changed since.
    if (snapshot.ticketValue != null) this.tournament.ticketValue = snapshot.ticketValue;
    this.finished = Array.isArray(snapshot.finished) ? snapshot.finished.map((record) => ({ ...record })) : [];
    this.winner = snapshot.winner || null;
    const tables = [];
    for (const flight of Array.isArray(snapshot.flights) ? snapshot.flights : []) {
      const table = this.ensureFlight(Number(flight.index));
      if (!table) continue;
      table.holdStart = true;
      for (const p of Array.isArray(flight.players) ? flight.players : []) {
        if (table.seatOf(p.id)) continue;
        const stack = Number(p.stack) >= 0 ? Number(p.stack) : 0;
        // Older snapshots omitted the flag. Only generated bot IDs have this form; user IDs are numeric.
        const isBot = p.isBot === true || (p.isBot == null && typeof p.id === 'string' && /^bot-.+-\d+-\d+$/.test(p.id));
        const identity = { id: p.id, nick: p.nick, avatar: p.avatar || '', isBot };
        let result = table.sit(identity, Number.isInteger(p.seat) ? p.seat : null, stack);
        if (!result.ok) {
          console.error('tournament restore seat', this.id, table.cfg.id, p.nick, result.error);
          result = table.sit(identity, null, stack);
        }
        const seated = table.seatOf(p.id)?.player;
        if (seated) {
          seated.away = !!p.away;
          seated.sittingOut = !!(p.sittingOut || p.away);
        }
      }
      table.finished = this.finished
        .filter((record) => record.tableId === flight.id)
        .map((record) => ({ id: record.id, nick: record.nick, place: record.place, payout: record.payout }));
      table.button = flight.button ?? table.button;
      table.handStartStack = flight.handStartStack || {};
      if (table.occupiedSeats().some(s => s.player.stack === 0)) table.nextHandAt = 1;
      tables.push(table);
    }
    this.roundDue = Array.isArray(snapshot.roundDue) ? new Set(snapshot.roundDue) : null;
    for (const table of tables) {
      table.holdStart = false;
      table.maybeStart?.();
      this.ops.broadcast(table.cfg.id);
      console.log('tournament restore seated', this.id, table.cfg.id, table.occupiedSeats().length);
    }
    return true;
  }

  /** Seats per flight, read from the live tables. */
  flightState() {
    return this.flights.map((flight) => {
      const table = this.ops.table(flight.id);
      const handLive = !!table?.handInProgress();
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
          inHand: !!seat.player.inHand,
          movable: isMovable(seat.player, handLive),
          seat: seat.index,
          away: !!seat.player.away,
          sittingOut: !!seat.player.sittingOut,
        })) : [],
      };
    });
  }

  /**
   * The paid places for this field (DanGG rule, see tournament.js). The field
   * is the registered entrants, or everyone seated or busted so far if more;
   * `minField` covers a bust that is not recorded yet.
   */
  payouts(minField = 0) {
    const seen = this.alivePlayers().length + this.finished.length;
    const field = Math.max(Number(this.tournament.entrants) || 0, seen, minField);
    const { mode, ticket, ticketValue } = this.tournament;
    return payoutTable(field, this.tournament.prizePool, { mode, ticket, ticketValue });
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
    const remaining = this.flights.length > 1 ? this.playersRemaining() : 0;
    const paid = remaining ? this.payouts(remaining + this.finished.length).filter(p => p.amount > 0 || p.ticket).length : 0;
    // A forfeit can burst the bubble while another flight still owes its result.
    const active = (paid > 0 && remaining === paid + 1) ||
      (this.roundDue !== null && (!this.roundFinished() || this.pendingBusts().length > 0));
    if (!active) this.roundDue = null;
    else this.roundDue ??= new Set(); // drain hands already in progress before the first round
    this.tournament.handForHand = active;
    return active;
  }

  roundTables() {
    return this.flights.filter(f => {
      const table = this.ops.table(f.id);
      return table && (table.handInProgress() || table.occupiedSeats().filter(s => s.player.stack > 0).length >= 2);
    }).map(f => f.id);
  }

  roundFinished() {
    return !this.anyHandInProgress() && !this.roundTables().some(id => this.roundDue?.has(id));
  }

  canDeal(id) {
    if (!this.refreshBubble()) return true;
    if (this.roundFinished()) {
      if (this.pendingBusts().length) return false;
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
    return syncBlindClock(this.tournament, now);
  }

  /**
   * Start the blind clock at the event's real start: level 1 from `now`. A room
   * cached before the start (an early /play, a lobby view) must not count the
   * time it waited as blind levels.
   */
  startClock(now = Date.now()) {
    this.tournament.level = 1;
    this.tournament.levelStartedAt = now;
  }

  /** Create a flight table if it is not open yet. */
  ensureFlight(index) {
    const existing = this.flights.find((f) => f.index === index);
    if (existing) {
      const open = this.ops.table(existing.id);
      if (open) return open;
      // The table was closed underneath us (an admin close, an idle sweep):
      // forget the stale flight and open a fresh table at the same index.
      this.flights = this.flights.filter((f) => f.index !== index);
    }
    if (index > this.maxTables) return null;
    this.syncLevel();
    const tableId = flightTableId(this.id, index);
    const table = this.ops.createTable({ tableId, index, tournament: this.tournament, room: this });
    if (!table) return null;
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
   * so the caller can send the client there.
   */
  seat(player, { stack, fillBots = true } = {}) {
    const placed = this.allocate(player, stack, fillBots ? null : this.humanField([player]));
    if (!placed.ok || placed.reconnect) return placed.response;
    const { table } = placed;
    // Keep a free event's flight full the way the single-table tournament did;
    // an event with prize money never gets bots (`fillBots: false`).
    const free = table.cfg.seats - table.occupiedSeats().length;
    if (fillBots && free > 0) table.fillBots(free);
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
    const field = this.humanField(registrants || []);
    // Preserve registration priority for legacy fields above today's event cap:
    // draw seats for admitted entries, never draw which entries get refunded.
    let available = this.maxTables * this.seats - this.humanField([]);
    const draw = (registrants || []).filter(r => {
      if (this.tableOf(r.id) || available-- > 0) return true;
      failed.push({ id: r.id, error: 'This tournament is full' });
      return false;
    });
    for (let i = draw.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [draw[i], draw[j]] = [draw[j], draw[i]];
    }
    for (const registrant of draw) {
      const placed = this.allocate(registrant, stack, field, true);
      if (!placed.ok) {
        failed.push({ id: registrant.id, error: placed.response.error });
        continue;
      }
      const { response, table } = placed;
      if (!response.reconnect) {
        const sat = table.seatOf(registrant.id)?.player;
        if (sat) Object.assign(sat, { away: true, sittingOut: true });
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

  /**
   * Open as many flights as `count` bots need and fill them (demo events with no
   * registrants yet). Humans who join later take a bot's seat through `seat()`.
   * `names` (optional) are the bots' nicknames in seating order. Returns how many
   * bots were seated.
   */
  seedBots(count, names = []) {
    if (this.winner) return 0;
    let remaining = Math.max(0, Math.floor(Number(count) || 0));
    let seeded = 0;
    for (let index = 1; remaining > 0 && index <= this.maxTables; index++) {
      const table = this.ensureFlight(index);
      if (!table) break;
      const free = table.cfg.seats - table.occupiedSeats().length;
      const added = free > 0 ? table.fillBots(Math.min(free, remaining), names.slice(seeded)) : 0;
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
   */
  allocate(player, stack, field = null, batch = false) {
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
    const humansByIndex = new Map();
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      humansByIndex.set(flight.index, table ? table.humans().length : 0);
    }
    const index = field == null
      ? nextFlightIndex(humansByIndex, this.seats, this.maxTables)
      : spreadFlightIndex(humansByIndex, field, this.seats, this.maxTables);
    if (index == null) return refuse('This tournament is full');
    const table = this.ensureFlight(index);
    if (!table) return refuse('No table available');
    if (table.occupiedSeats().length >= table.cfg.seats && !this.ops.evictBot(table)) {
      return refuse('No seat available at this table');
    }
    const hold = table.holdStart;
    if (batch) table.holdStart = true;
    let result;
    try {
      result = table.sit({ id: player.id, nick: player.nick, avatar: player.avatar || '' }, drawSeat(table), stack);
    } finally { table.holdStart = hold; }
    if (!result.ok) return { ok: false, response: result };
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
    if (this.winner) return null;
    if (this.isFinished(player.id)) return null;
    const pending = this.pendingBusts();
    if (!pending.some((bust) => bust.id === player.id)) {
      // Reported by a table the room cannot see as settled: rank it first (lowest).
      pending.unshift({ id: player.id, nick: player.nick, tableId, startStack: -1, seatOrder: Infinity, flightIndex: Infinity });
    }
    const ordered = [...pending].sort(compareBustOrder);
    const remaining = this.playersRemaining() + (this.tableOf(player.id) ? 0 : 1);
    const field = remaining + this.finished.length;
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
      return this.crown({ id: player.id, nick: player.nick, tableId });
    }
    return this.onBust(tableId, player);
  }

  recordBust(bust, place, field) {
    const payouts = this.payouts(field);
    const payout = payoutFor(payouts, place);
    const record = { id: bust.id, nick: bust.nick, place, payout, tableId: bust.tableId };
    this.ops.persistBust({
      tournamentId: this.id, tableId: bust.tableId, playerId: bust.id, nick: bust.nick, place, payout,
      ticket: ticketFor(payouts, place), // a satellite seat below 1st
    });
    this.finished.push(record);
    return record;
  }

  isFinished(playerId) {
    return this.finished.some((record) => record.id === playerId);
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
  pendingBusts() {
    const pending = [];
    for (const flight of this.flights) {
      const table = this.ops.table(flight.id);
      if (!table || table.handInProgress()) continue;
      const size = Number(table.cfg?.seats) || 1;
      const button = Number.isInteger(table.button) ? table.button : -1;
      for (const seat of table.occupiedSeats()) {
        const p = seat.player;
        if (!p || Number(p.stack) > 0 || this.isFinished(p.id)) continue;
        pending.push({
          id: p.id,
          nick: p.nick,
          tableId: flight.id,
          startStack: Number(table.handStartStack?.[p.id]) || 0,
          seatOrder: (((seat.index - button - 1) % size) + size) % size,
          flightIndex: flight.index,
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
        if (handLive || Number(p.stack) > 0) {
          alive.push({ id: p.id, nick: p.nick, isBot: !!p.isBot, stack: p.stack, tableId: flight.id, index: flight.index });
        }
      }
    }
    return alive;
  }

  anyHandInProgress() {
    return this.flights.some((flight) => this.ops.table(flight.id)?.handInProgress());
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
    if (this.winner) return this.winner;
    if (!this.finished.length && !this.anyHandDealt()) return null;
    // Chips leave the stack when they are bet, so wait for every table to be
    // between hands before calling anyone the last player standing.
    if (this.anyHandInProgress()) return null;
    // The final hand is resolved only once its table cleared the post-hand
    // delay and every bust from it is ranked, so 2nd place is always paid.
    if (this.anyHandPending() || this.pendingBusts().length) return null;
    const alive = this.alivePlayers();
    if (alive.length !== 1) return null;
    return this.crown(alive[0]);
  }

  /** Record `winner` ({ id, nick, tableId }) as 1st place and close the event. */
  crown(winner) {
    const finish = {
      id: winner.id,
      nick: winner.nick,
      prize: payoutFor(this.payouts(), 1),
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

  /** A flight between hands whose showdown delay has not run out yet. */
  anyHandPending() {
    return this.flights.some((flight) => Number(this.ops.table(flight.id)?.nextHandAt) > 0);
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
  sweep() {
    if (this.winner) return { moves: [], broken: [] };
    this.pruneClosedFlights();
    this.checkWinner();
    if (this.winner) return { moves: [], broken: [] };
    if (this.refreshBubble() && (!this.roundFinished() || this.pendingBusts().length)) return { moves: [], broken: [] };
    const consolidated = this.consolidateTables();
    // A break still due waits for its table's hand: balancing now would only
    // move players onto a table that is about to close.
    const moves = this.consolidationTarget() ? [] : this.balance();
    const broken = [...consolidated, ...this.breakShortTables()];
    return { moves, broken };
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
    if (!source || source.handInProgress()) return false;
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
    source.emit({ type: 'table_break', tableId, moved: players.map((p) => ({ id: p.id, nick: p.nick })) });
    return this.closeFlight(tableId);
  }

  /** Move one player with their stack and connection flags intact. */
  movePlayer({ playerId, from, to }, reason) {
    const source = this.ops.table(from);
    const target = this.ops.table(to);
    if (!source || !target || source.cfg.id === target.cfg.id) return null;
    const seat = source.seatOf(playerId);
    if (!seat?.player) return null;
    const player = seat.player;
    if (!isMovable(player, source.handInProgress())) return null;
    if (target.occupiedSeats().length >= target.cfg.seats) return null;
    const profile = {
      id: player.id, nick: player.nick, avatar: player.avatar, isBot: !!player.isBot,
      timeBankCards: player.timeBankCards, timeBankHands: player.timeBankHands,
    };
    const stack = player.stack;
    const flags = {
      disconnected: player.disconnected,
      disconnectedAt: player.disconnectedAt,
      sittingOut: player.sittingOut,
      sitOutNextHand: player.sitOutNextHand,
      away: player.away,
      awayChoice: player.awayChoice,
    };
    source.stand(player.id);
    const result = target.sit(profile, drawSeat(target, reason === 'balance' && source.bbSeat >= 0 && target.bbSeat >= 0
      ? (seat.index - source.bbSeat + this.seats) % this.seats : null), stack);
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

  closeFlight(tableId) {
    const table = this.ops.table(tableId);
    if (table?.humans().length) return false; // never strand a human on a closing table
    this.flights = this.flights.filter((flight) => flight.id !== tableId);
    this.ops.closeTable(tableId);
    return true;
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

function drawSeat(table, blindDistance = null) {
  const occupied = new Set(table.occupiedSeats().map(s => s.index));
  let free = table.offerableSeats?.() ?? Array.from({ length: table.cfg.seats }, (_, i) => i).filter(i => !occupied.has(i));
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
