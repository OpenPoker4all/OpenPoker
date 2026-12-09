import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  ensureTicketTable, issueSeatTicket, findUsableTicket, redeemTicketForEntry,
  restoreTicketForEntry, expireTickets, convertSeatTicket, listTickets, settleSeatTicket,
} from './typed-tickets.js';

const HOUR = 3600000;
const iso = ms => new Date(Date.now() + ms).toISOString();

function fixture({ tickets = 1 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,tickets INTEGER NOT NULL);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,status TEXT,play_money INTEGER,buyin INTEGER,fee INTEGER,
      start_at TEXT,max_players INTEGER,entrants INTEGER,name TEXT);
    CREATE TABLE transactions(id INTEGER PRIMARY KEY,user_id INTEGER,kind TEXT,currency TEXT,amount INTEGER,
      balance_after INTEGER,memo TEXT,session_id TEXT,reference TEXT,tournament_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,reference));
  `);
  db.prepare('INSERT INTO users VALUES(1,?)').run(tickets);
  const add = db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?,?,?)');
  add.run('major', 'registering', 1, 1000, 100, iso(HOUR), 9, 2, 'Major');
  add.run('other', 'registering', 1, 1000, 100, iso(HOUR), 9, 2, 'Other');
  add.run('cash', 'registering', 0, 1000, 100, iso(HOUR), 9, 2, 'USD event');
  ensureTicketTable(db);
  return db;
}

const tour = (db, id) => db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
const count = db => db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets;
const ticketRow = (db, ref) => db.prepare('SELECT * FROM user_tickets WHERE source_reference=?').get(ref);
const txn = (db, ref) => db.prepare('SELECT * FROM transactions WHERE reference=?').get(ref);

test('issuing a seat ticket is idempotent and does not change the counted wallet', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'satellite:ticket:sat' });
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'satellite:ticket:sat' });
  const rows = db.prepare('SELECT * FROM user_tickets').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'seat');
  assert.equal(rows[0].state, 'issued');
  assert.equal(count(db), 1);
});

test('a seat ticket matches only its own target', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  assert.equal(findUsableTicket(db, { userId: 1, tournament: tour(db, 'other') }), null);
  assert.equal(findUsableTicket(db, { userId: 1, tournament: tour(db, 'major') }).source_reference, 'r1');
});

test('a converted value ticket buys any Play Money event with the same buy-in plus fee', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  assert.equal(convertSeatTicket(db, { userId: 1, sourceReference: 'r1', tournament: tour(db, 'major') }), true);
  const row = ticketRow(db, 'r1');
  assert.equal(row.kind, 'value');
  assert.equal(row.value, 1100);
  assert.equal(row.original_target_tournament_id, 'major');
  assert.equal(row.target_tournament_id, null);
  assert.equal(count(db), 1);
  assert.equal(findUsableTicket(db, { userId: 1, tournament: tour(db, 'other') }).source_reference, 'r1');
  assert.equal(findUsableTicket(db, { userId: 1, tournament: tour(db, 'cash') }), null);
});

test('conversion never applies to a USD target', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'cash', sourceReference: 'r1' });
  assert.equal(convertSeatTicket(db, { userId: 1, sourceReference: 'r1', tournament: tour(db, 'cash') }), false);
  assert.equal(ticketRow(db, 'r1').kind, 'seat');
});

test('the ticket that expires first is used first', () => {
  const db = fixture({ tickets: 2 });
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'late', expiresAt: iso(48 * HOUR) });
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'soon', expiresAt: iso(2 * HOUR) });
  assert.equal(findUsableTicket(db, { userId: 1, tournament: tour(db, 'major') }).source_reference, 'soon');
});

test('redeeming uses the ticket once, writes TICKET -1 and keeps the count in sync', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  const first = redeemTicketForEntry(db, { userId: 1, tournament: tour(db, 'major'), entryId: 'e1' });
  const again = redeemTicketForEntry(db, { userId: 1, tournament: tour(db, 'major'), entryId: 'e1' });
  assert.equal(first.source_reference, 'r1');
  assert.equal(again.source_reference, 'r1');
  assert.equal(ticketRow(db, 'r1').state, 'redeemed');
  assert.equal(ticketRow(db, 'r1').redeemed_entry_id, 'e1');
  assert.equal(count(db), 0);
  const t = txn(db, 'ticket:redeem:e1');
  assert.equal(t.kind, 'ticket_redeem');
  assert.equal(t.currency, 'TICKET');
  assert.equal(t.amount, -1);
  assert.equal(t.balance_after, 0);
});

test('redeeming returns null when there is no matching ticket', () => {
  const db = fixture();
  assert.equal(redeemTicketForEntry(db, { userId: 1, tournament: tour(db, 'major'), entryId: 'e1' }), null);
  assert.equal(count(db), 1);
});

test('an expired ticket is skipped and written off once', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1', expiresAt: iso(-HOUR) });
  assert.equal(findUsableTicket(db, { userId: 1, tournament: tour(db, 'major') }), null);
  assert.equal(expireTickets(db, 1), 1);
  assert.equal(expireTickets(db, 1), 0);
  const row = ticketRow(db, 'r1');
  assert.equal(row.state, 'expired');
  assert.equal(txn(db, `ticket:expire:${row.id}`).amount, -1);
  assert.equal(count(db), 0);
});

test('a withdrawal gives the ticket back once', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  redeemTicketForEntry(db, { userId: 1, tournament: tour(db, 'major'), entryId: 'e1' });
  assert.equal(restoreTicketForEntry(db, { userId: 1, entryId: 'e1' }), true);
  assert.equal(restoreTicketForEntry(db, { userId: 1, entryId: 'e1' }), false);
  const row = ticketRow(db, 'r1');
  assert.equal(row.state, 'issued');
  assert.equal(row.redeemed_entry_id, null);
  assert.equal(txn(db, 'ticket:restore:e1').amount, 1);
  assert.equal(count(db), 1);
});

test('a restored ticket can be redeemed again for a new entry', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  redeemTicketForEntry(db, { userId: 1, tournament: tour(db, 'major'), entryId: 'e1' });
  restoreTicketForEntry(db, { userId: 1, entryId: 'e1' });
  assert.equal(redeemTicketForEntry(db, { userId: 1, tournament: tour(db, 'major'), entryId: 'e2' }).source_reference, 'r1');
  assert.equal(count(db), 0);
});

test('listTickets shows the player their own tickets, newest first', () => {
  const db = fixture({ tickets: 2 });
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'a' });
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'other', sourceReference: 'b' });
  issueSeatTicket(db, { userId: 2, targetTournamentId: 'major', sourceReference: 'c' });
  const list = listTickets(db, 1);
  assert.deepEqual(list.map(t => t.sourceReference), ['b', 'a']);
  assert.equal(list[0].targetName, 'Other');
  assert.equal(list[0].state, 'issued');
});

test('two winners of the same satellite each get their own seat ticket', () => {
  const db = fixture();
  db.prepare('INSERT INTO users VALUES(2,1)').run();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'satellite:ticket:sat' });
  issueSeatTicket(db, { userId: 2, targetTournamentId: 'major', sourceReference: 'satellite:ticket:sat' });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM user_tickets WHERE source_reference='satellite:ticket:sat'").get().n, 2);
  assert.equal(convertSeatTicket(db, { userId: 2, sourceReference: 'satellite:ticket:sat', tournament: tour(db, 'major') }), true);
  assert.equal(db.prepare("SELECT kind FROM user_tickets WHERE user_id=1").get().kind, 'seat', 'converting one winner leaves the other alone');
});

test('a value ticket matches by what the entry costs in the wallet, not by the raw buy-in', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  convertSeatTicket(db, { userId: 1, sourceReference: 'r1', tournament: tour(db, 'major') });
  // A GG-format Play Money event with the same written buy-in charges 100x in the wallet.
  const gg = { ...tour(db, 'other'), id: 'gg', payout_curve: 'gg' };
  assert.equal(findUsableTicket(db, { userId: 1, tournament: gg }), null, 'legacy 1,100 does not buy a GG 110,000 entry');
  const ggSame = { ...gg, buyin: 10, fee: 1 };
  assert.equal(findUsableTicket(db, { userId: 1, tournament: ggSame }).source_reference, 'r1', 'same wallet cost matches');
});

test('a value ticket never buys a special-format or chip-economy event', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  convertSeatTicket(db, { userId: 1, sourceReference: 'r1', tournament: tour(db, 'major') });
  assert.equal(findUsableTicket(db, { userId: 1, tournament: { ...tour(db, 'other'), ruleset: 'play_flip_go', buyin: 10, fee: 1 } }), null);
  assert.equal(findUsableTicket(db, { userId: 1, tournament: { ...tour(db, 'other'), chip_economy: 1 } }), null);
});

test('a settled seat is neither usable nor restorable', () => {
  const db = fixture();
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r1' });
  redeemTicketForEntry(db, { userId: 1, tournament: tour(db, 'major'), entryId: 'e1' });
  assert.equal(settleSeatTicket(db, { userId: 1, entryId: 'e1' }), true);
  assert.equal(settleSeatTicket(db, { userId: 1, entryId: 'e1' }), false, 'once');
  assert.equal(ticketRow(db, 'r1').state, 'paid_out');
  assert.equal(restoreTicketForEntry(db, { userId: 1, entryId: 'e1' }), false);
  issueSeatTicket(db, { userId: 1, targetTournamentId: 'major', sourceReference: 'r2' });
  assert.equal(settleSeatTicket(db, { userId: 1, sourceReference: 'r2' }), true);
  assert.equal(findUsableTicket(db, { userId: 1, tournament: tour(db, 'major') }), null);
});
