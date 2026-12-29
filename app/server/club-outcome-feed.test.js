// The bell tells a player what the Club owner decided about a request to join.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, writeFixture } from './test-helpers.js';

test('the bell lists a Club owner\'s answer to a request to join, and it can be marked read', async () => {
  const server = await startServer();
  try {
    const token = await server.login('DansiDanutz', 'ggpoker');
    const decided = new Date(Date.now() - 60_000).toISOString();
    // The server writes to the same file: the helper waits for its writers instead of failing on a lock.
    const owners = writeFixture(server.dataDir, (db) => {
      const player = db.prepare('SELECT id FROM users WHERE nick = ?').get('DansiDanutz').id;
      const others = db.prepare('SELECT id, nick FROM users WHERE id <> ? ORDER BY id LIMIT 2').all(player);
      assert.equal(others.length, 2, 'the seeded data has two other accounts to own Clubs');
      const add = db.prepare('INSERT INTO organizer_club_members (organizer_id,user_id,status,created_at,updated_at) VALUES (?,?,?,?,?)');
      add.run(others[0].id, player, 'approved', decided, decided);
      add.run(others[1].id, player, 'rejected', decided, decided);
      return others;
    });

    const first = (await server.get('/api/notifications', { token })).data;
    const news = first.items.filter((item) => item.kind === 'club');
    assert.deepEqual(news.map((item) => item.key).sort(), [`club:${owners[0].id}:approved:${decided}`, `club:${owners[1].id}:rejected:${decided}`].sort());
    const welcome = news.find((item) => item.key.includes(':approved:'));
    assert.equal(welcome.title, `You are now a member of ${owners[0].nick} Club`);
    assert.equal(welcome.link, `/organizers?club=${owners[0].id}`);
    assert.equal(news.find((item) => item.key.includes(':rejected:')).body, 'You can ask again after 24 hours.');

    await server.post('/api/notifications/read', { token, body: { keys: [welcome.key] } });
    const after = (await server.get('/api/notifications', { token })).data;
    assert.deepEqual(after.items.filter((item) => item.kind === 'club').map((item) => item.key), [`club:${owners[1].id}:rejected:${decided}`]);
  } finally { await server.stop(); }
});
