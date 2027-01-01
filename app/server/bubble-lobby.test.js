// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';
import * as display from '../src/lib/tournamentBadges.ts';

test('a configured refund is not advertised as active below the entry threshold', async () => {
  const srv = await startServer();
  const db = openFixtureDb(srv.dataDir);
  const id = 'gg-daily-guarantees-nlh';
  try {
    for (const [entries, places] of [[8, 0], [9, 0], [10, 1], [12, 1], [100, 2]]) {
      db.prepare('UPDATE tournaments SET entrants=? WHERE id=?').run(entries, id);
      const { data } = await srv.get('/api/tournaments/' + id);
      const t = data.tournament;
      assert.equal(t.bubbleProtectedPlaces, places);
      const list = (await srv.get('/api/tournaments')).data.tournaments;
      const row = list.find(event => event.id === id);
      assert.equal(row.bubbleProtectedPlaces, places);
      assert.equal(display.tournamentFormatBadges(row, 20).some(b => b.key === 'bubble'), places > 0);
      assert.match(display.bubbleProtectionText(t, true), /10\+ entries/);
      const value = display.bubbleProtectionText(t, false);
      if (places === 0) assert.match(value, /Unavailable.*10 entries/);
      else assert.match(value, new RegExp(places + ' place.*buy-in and fee'));
    }
  } finally { db.close(); await srv.stop(); }
});
