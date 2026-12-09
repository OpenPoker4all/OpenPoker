// A player holding a typed ticket for an event enters it with the ticket instead of paying, and
// gets the ticket back (never money) when the entry is withdrawn or the event is cancelled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'typed-ticket-entry-'));
process.env.GGPOKER_DATA = dir;
const mod = await import('./db.js');
const { issueSeatTicket } = await import('./typed-tickets.js');
const { db } = mod;
test.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

let serial = 0;
function setup() {
  serial += 1;
  const base = db.prepare('SELECT * FROM tournaments ORDER BY id LIMIT 1 OFFSET ?').get(serial - 1);
  const t = { ...base, buyin: 1000, fee: 100, bounty: 0, bounty_variant: null, mode: 'STANDARD', play_money: 1, ruleset: '', chip_economy: 0, payout_curve: null };
  const user = db.prepare('SELECT id FROM users ORDER BY balance DESC, id LIMIT 1').get();
  const ref = `test-award:${serial}`;
  db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=?').run(user.id);
  issueSeatTicket(db, { userId: user.id, targetTournamentId: t.id, sourceReference: ref });
  db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(t.id);
  db.prepare('UPDATE tourney_award_entries SET entry_id=NULL WHERE tournament_id=?').run(t.id);
  return { t, uid: user.id, ref, entry: `ticket-entry-${serial}` };
}
const tickets = uid => db.prepare('SELECT tickets FROM users WHERE id=?').get(uid).tickets;
const ticketRow = ref => db.prepare('SELECT * FROM user_tickets WHERE source_reference=?').get(ref);
const moneyFor = (uid, entry) => db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND reference IN ('entry:'||?,'withdraw:'||?)").get(uid, entry, entry).n;

test('a matching ticket pays the entry instead of the wallet', () => {
  const { t, uid, ref, entry } = setup();
  const before = tickets(uid);
  mod.registerTournamentEntry(uid, t, entry);
  assert.equal(moneyFor(uid, entry), 0, 'no buy-in is charged');
  assert.equal(ticketRow(ref).state, 'redeemed');
  assert.equal(ticketRow(ref).redeemed_entry_id, entry);
  assert.equal(tickets(uid), before - 1);
  assert.ok(db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(t.id, uid));
});

test('withdrawing a ticket entry gives the ticket back, not money', () => {
  const { t, uid, ref, entry } = setup();
  const before = tickets(uid);
  mod.registerTournamentEntry(uid, t, entry);
  mod.refundTournamentEntry(uid, t);
  assert.equal(ticketRow(ref).state, 'issued');
  assert.equal(tickets(uid), before);
  assert.equal(moneyFor(uid, entry), 0);
  assert.equal(db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(t.id, uid), undefined);
});

test('cancelling the event gives each ticket entry its ticket back once', () => {
  const { t, uid, ref, entry } = setup();
  const before = tickets(uid);
  mod.registerTournamentEntry(uid, t, entry);
  mod.refundTournamentEntries(t, 'Cancelled');
  mod.refundTournamentEntries(t, 'Cancelled');
  assert.equal(ticketRow(ref).state, 'issued');
  assert.equal(tickets(uid), before);
  assert.equal(moneyFor(uid, entry), 0);
});

test('an underfilled event gives a ticket entry its ticket back', () => {
  const { t, uid, ref, entry } = setup();
  const before = tickets(uid);
  mod.registerTournamentEntry(uid, t, entry);
  mod.refundUnderfilledTournament(t, () => true);
  assert.equal(ticketRow(ref).state, 'issued');
  assert.equal(tickets(uid), before);
});

test('a ticket entry starts the run that counts rebuys', () => {
  const { t, uid, entry } = setup();
  mod.registerTournamentEntry(uid, t, entry);
  mod.buyTournamentReload(uid, t, 'rebuy', 'r1', { price: 1000, chips: 1000 }, () => {});
  assert.equal(mod.reloadsUsed(t.id, uid, 'rebuy'), 1);
});

test('a bounty event never takes a ticket', () => {
  const { t, uid, ref, entry } = setup();
  mod.registerTournamentEntry(uid, { ...t, bounty: 500 }, entry);
  assert.equal(ticketRow(ref).state, 'issued');
  assert.equal(moneyFor(uid, entry), 1);
});

test('cancelling a re-entered run gives back the ticket of every ticket-funded bullet', () => {
  const { t, uid, ref, entry } = setup();
  const second = `test-award:${serial}:b`;
  db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=?').run(uid);
  issueSeatTicket(db, { userId: uid, targetTournamentId: t.id, sourceReference: second });
  const before = tickets(uid);
  mod.registerTournamentEntry(uid, t, entry);
  db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(t.id, uid); // busted, re-enters
  mod.registerTournamentEntry(uid, t, entry + ':re');
  assert.equal(tickets(uid), before - 2);
  mod.refundTournamentEntries(t, 'Cancelled');
  mod.refundTournamentEntries(t, 'Cancelled');
  assert.equal(ticketRow(ref).state, 'issued');
  assert.equal(ticketRow(second).state, 'issued');
  assert.equal(tickets(uid), before, 'both bullets restored, once');
});

test('an underfilled target refunds a satellite seat its value once and never also restores the ticket', () => {
  const { t, uid } = setup();
  const seatRef = `satellite:ticket:test-sat-${serial}`;
  const entryId = `satellite:test-sat-${serial}:${uid}`;
  issueSeatTicket(db, { userId: uid, targetTournamentId: t.id, sourceReference: seatRef });
  db.prepare("UPDATE user_tickets SET state='redeemed', redeemed_entry_id=? WHERE source_reference=?").run(entryId, seatRef);
  db.prepare('UPDATE users SET tickets=tickets-1 WHERE id=?').run(uid);
  db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
    VALUES(?,'satellite_target_redeem','TICKET',-1,0,'Satellite entry',?,?,?)`).run(uid, entryId, 'satellite:redeem:test-sat-' + serial, t.id);
  db.prepare('INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,?)').run(t.id, uid, entryId);
  db.prepare('UPDATE tournaments SET buyin=1000, fee=100 WHERE id=?').run(t.id);
  const before = tickets(uid);
  mod.refundUnderfilledTournament(t, () => true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND reference='withdraw:'||?").get(uid, entryId).n, 1, 'seat value refunded');
  assert.equal(ticketRow(seatRef).state, 'paid_out');
  assert.equal(tickets(uid), before, 'the ticket is not also given back');
});
