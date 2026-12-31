// SPDX-License-Identifier: AGPL-3.0-only
// An administrator's request that arrives broken must change nothing. Read as empty, it once saved a table,
// an event, a mission or a promotion made of defaults.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb } from './test-helpers.js';

test('a broken admin request is refused and saves nothing', async () => {
  const server = await startServer({ env: { GGPOKER_ADMIN_PASSWORD: 'admin123' } });
  const db = openFixtureDb(server.dataDir);
  try {
    const { token } = (await server.post('/api/auth/login', { body: { login: 'admin', password: 'admin123' } })).data;
    assert.equal((await server.post('/api/admin/confirm-login', { token, body: { password: 'admin123' } })).status, 200);
    const send = (path, body) => fetch(server.base + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body });
    const count = (table) => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
    for (const table of ['tables', 'tournaments', 'missions', 'banners']) {
      const before = count(table);
      for (const body of ['{"name":"Half a req', '[]', '"text"']) {
        const response = await send(`/api/admin/${table}`, body);
        assert.equal(response.status, 400, `${table} ${body}`);
        assert.match((await response.json()).error, /Nothing was changed/);
      }
      assert.equal(count(table), before, table);
    }
    assert.equal((await send('/api/admin/missions', JSON.stringify({ title: 'Whole request' }))).status, 200);

    const unreadable = await send('/api/admin/tournaments/%E0%A4%A/cancel', '{}');
    assert.equal(unreadable.status, 400);
  } finally { db.close(); await server.stop(); }
});
