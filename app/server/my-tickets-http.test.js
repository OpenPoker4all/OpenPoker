import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';
import { issueSeatTicket } from './typed-tickets.js';

test('a player sees only their own tickets, and expired ones are written off', async () => {
  const srv = await startServer();
  try {
    const owner = await srv.post('/api/auth/register', { body: { login: 'ticket_owner', nick: 'Ticket Owner', password: 'secret12' } });
    const other = await srv.post('/api/auth/register', { body: { login: 'ticket_other', nick: 'Ticket Other', password: 'secret12' } });
    const uid = owner.data.user.id;
    const db = openFixtureDb(srv.dataDir);
    let start;
    try {
      start = db.prepare('SELECT tickets FROM users WHERE id=?').get(uid).tickets;
      db.prepare('UPDATE users SET tickets=tickets+2 WHERE id=?').run(uid);
      const target = db.prepare('SELECT id FROM tournaments LIMIT 1').get().id;
      issueSeatTicket(db, { userId: uid, targetTournamentId: target, sourceReference: 'award:live' });
      issueSeatTicket(db, { userId: uid, targetTournamentId: target, sourceReference: 'award:old', expiresAt: new Date(Date.now() - 60000).toISOString() });
    } finally { db.close(); }

    assert.equal((await srv.get('/api/me/tickets')).status, 401);
    const mine = await srv.get('/api/me/tickets', { token: owner.data.token });
    assert.equal(mine.status, 200);
    const byRef = Object.fromEntries(mine.data.tickets.map(t => [t.sourceReference, t.state]));
    assert.deepEqual(byRef, { 'award:live': 'issued', 'award:old': 'expired' });
    assert.deepEqual((await srv.get('/api/me/tickets', { token: other.data.token })).data.tickets, []);
    const me = await srv.get('/api/me', { token: owner.data.token });
    assert.equal(me.data.user.tickets, start + 1, 'the expired ticket left the counted wallet');
  } finally { await srv.stop(); }
});

test('a player with a matching ticket registers even without the cash price', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: { id: 'ticket-major', name: 'Ticket Major', mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 0, start_at: start, status: 'registering', max_players: 9, starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1 } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const player = await srv.post('/api/auth/register', { body: { login: 'ticket_holder', nick: 'Ticket Holder', password: 'secret12' } });
    const uid = player.data.user.id;
    const db = openFixtureDb(srv.dataDir);
    try {
      db.prepare('UPDATE users SET balance=0, tickets=tickets+1 WHERE id=?').run(uid);
      issueSeatTicket(db, { userId: uid, targetTournamentId: 'ticket-major', sourceReference: 'award:seat' });
    } finally { db.close(); }
    const auth = { token: player.data.token };
    const path = '/api/tournaments/ticket-major';
    const quote = (await srv.get(path, auth)).data.tournament.entryTicket;
    assert.equal(quote.kind, 'seat');
    assert.deepEqual((await srv.get('/api/tournaments', auth)).data.tournaments.find(t => t.id === 'ticket-major').entryTicket, quote);
    assert.equal((await srv.get(path, { token: admin })).data.tournament.entryTicket, null);
    assert.equal((await srv.post(path + '/register?ticketId=999999', auth)).status, 409);
    const reg = await srv.post(path + '/register?ticketId=' + quote.id, auth);
    assert.equal(reg.data.ticketKind, 'seat');
    assert.equal(reg.status, 200, JSON.stringify(reg.data));
    const check = openFixtureDb(srv.dataDir);
    try {
      assert.equal(check.prepare("SELECT state FROM user_tickets WHERE user_id=? AND source_reference='award:seat'").get(uid).state, 'redeemed');
      assert.equal(check.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind='tourney_buyin'").get(uid).n, 0);
    } finally { check.close(); }
    const broke = await srv.post('/api/auth/register', { body: { login: 'no_ticket', nick: 'No Ticket', password: 'secret12' } });
    const db2 = openFixtureDb(srv.dataDir);
    try { db2.prepare('UPDATE users SET balance=0 WHERE id=?').run(broke.data.user.id); } finally { db2.close(); }
    assert.equal((await srv.post('/api/tournaments/ticket-major/register', { token: broke.data.token })).status, 400, 'no ticket and no cash is still refused');
  } finally { await srv.stop(); }
});
