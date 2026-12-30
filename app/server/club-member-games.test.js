import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

test('a club page opens its games for members and tells everyone else how to get in', async (t) => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  t.after(() => srv.stop());
  const join = async (login) => (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'club-games-test' } })).data;
  const [owner, member, visitor] = [await join('clubowner'), await join('clubmember'), await join('clubvisitor')];
  const post = async (path, who, body = {}) => { const r = await srv.post(path, { token: who.token, body }); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.data)}`); return r.data; };
  const get = (path, who) => srv.get(path, who ? { token: who.token } : {});
  await post('/api/marketplace/billing/free-week', owner);
  const event = await post('/api/tournaments/host', owner, { name: 'Club Cup', game: 'nlhe', buyin: 1000, fee: 100, start_at: new Date(Date.now() + 864e5).toISOString(), max_players: 20, starting_stack: 10000, idempotencyKey: 'club-cup-1' });
  const slug = (await get(`/api/organizers/${owner.user.id}`)).data.slug;
  const canPlay = async who => (await get(`/api/tenant?slug=${slug}`, who)).data.casino.viewerCanPlay;
  const seesEvent = async who => (await get(`/api/tournaments/${event.id}`, who)).status;

  await post(`/api/organizers/${owner.user.id}/knock`, member);
  assert.deepEqual([await canPlay(owner), await canPlay(member), await canPlay(visitor), await canPlay(null)], [true, false, false, false], 'a waiting request is not access');
  assert.deepEqual([await seesEvent(owner), await seesEvent(member), await seesEvent(visitor), await seesEvent(null)], [200, 404, 404, 404]);

  const { requests: [request] } = (await get('/api/organizers/me/requests', owner)).data;
  await post(`/api/organizers/me/requests/${member.user.id}/respond`, owner, { decision: 'approved', reviewedAt: request.updatedAt ?? request.updated_at });
  assert.equal(await canPlay(member), true);
  assert.equal(await seesEvent(member), 200, 'an approved member opens the event the club page lists');
  assert.equal(await seesEvent(visitor), 404);
  const refused = await srv.post(`/api/tournaments/${event.id}/register`, { token: member.token, body: {} });
  const table = await post('/api/tables/host', owner, { name: 'Club Cash', game: 'nlhe', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 10000, seats: 6, idempotencyKey: 'club-cash-1' });
  const socket = srv.socket(member.token);
  t.after(() => socket.close());
  await socket.opened;
  socket.send({ type: 'join_table', tableId: table.id });
  const joined = await socket.nextType('joined');
  assert.deepEqual([joined.seat, joined.observe], [null, true], 'a member without Cash Chips watches instead of facing an empty table');
  assert.equal((await socket.nextType('error')).error, 'Not enough chips for this organizer');
  assert.deepEqual([refused.status, refused.data.error], [409, 'Buy or receive a ticket for this tournament first.'], 'seeing it is not entering it');
});
