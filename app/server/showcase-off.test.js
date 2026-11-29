import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, startServer } from './test-helpers.js';

// Turning the keeper off closes leftover demo events instead of leaving them half-alive.

let srv;
let dataDir;

before(async () => {
  const on = await startServer({ env: { GGPOKER_SHOWCASE_TOURNAMENTS: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  dataDir = on.dataDir;
  for (let i = 0; i < 50; i += 1) {
    const rows = (await on.get('/api/tournaments')).data.tournaments.filter((t) => t.id.startsWith('showcase-'));
    if (rows.length >= 9) break;
    await sleep(100);
  }
  await on.stop();
  srv = await startServer({ dataDir, env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
});

after(async () => { await srv?.stop(); });

test('with the flag off, no demo event stays registering or running', async () => {
  let open = [];
  for (let i = 0; i < 50; i += 1) {
    open = (await srv.get('/api/tournaments')).data.tournaments
      .filter((t) => t.id.startsWith('showcase-') && ['registering', 'running'].includes(t.status));
    if (!open.length) break;
    await sleep(100);
  }
  assert.deepEqual(open.map((t) => t.id), []);
});
