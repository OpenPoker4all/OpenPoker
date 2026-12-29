// A cancelled event must not advertise a prize. The server keeps the guarantee on a cancelled row (an
// underfilled event is cancelled with it), so this follows that row from the two endpoints the pages
// read to what the list, the phone row and the lobby show for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';
import { advertisedGuarantee, advertisedPrizePool, emptyPrizePoolText, listedPrizePool, NO_POOL_TEXT } from '../src/lib/tournamentPrizes.ts';
import { prizeShown } from '../src/lib/mobileLobby.ts';

const GUARANTEE = 100_000;
const HOUR = 3_600_000;

test('a cancelled event with a guarantee is listed with no prize, and an open one keeps its guarantee', async () => {
  const srv = await startServer();
  try {
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout=5000');
    const insert = db.prepare("INSERT INTO tournaments(id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,enabled) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)");
    insert.run('pool-cancelled', 'Cancelled with a guarantee', 'holdem', 1000, 100, GUARANTEE, new Date(Date.now() - HOUR).toISOString(), 'cancelled', 9, 0, 1000, 5, 0);
    insert.run('pool-open', 'Open with a guarantee', 'holdem', 1000, 100, GUARANTEE, new Date(Date.now() + 24 * HOUR).toISOString(), 'registering', 9, 0, 1000, 5, 0);
    db.close();

    const list = await srv.get('/api/tournaments');
    assert.equal(list.status, 200);
    const row = (id) => list.data.tournaments.find((t) => t.id === id);
    const cancelled = row('pool-cancelled');
    assert.ok(cancelled, 'a recently cancelled event is still listed');
    assert.equal(cancelled.gtd, GUARANTEE, 'the row still carries the guarantee');
    assert.equal(listedPrizePool(cancelled), 0, 'the list row and the detail panel show no amount');
    assert.equal(emptyPrizePoolText(cancelled, listedPrizePool(cancelled), String), NO_POOL_TEXT);
    assert.deepEqual(prizeShown(cancelled), { kind: 'none' }, 'the phone row shows a dash');
    assert.equal(advertisedGuarantee(cancelled), 0, 'no GTD tag, no Guarantee row, nothing added to the Guarantees total');

    const open = row('pool-open');
    assert.equal(listedPrizePool(open), GUARANTEE);
    assert.equal(emptyPrizePoolText(open, listedPrizePool(open), String), null, 'an open event shows its guarantee as the pool');
    assert.deepEqual(prizeShown(open), { kind: 'money', amount: GUARANTEE });
    assert.equal(advertisedGuarantee(open), GUARANTEE, 'an open event keeps its guarantee');

    // The lobby reads the detail endpoint, which still reports the guarantee as the pool.
    const detail = await srv.get('/api/tournaments/pool-cancelled');
    assert.equal(detail.status, 200);
    assert.equal(detail.data.tournament.status, 'cancelled');
    assert.equal(detail.data.prizePool, GUARANTEE);
    const shown = advertisedPrizePool(detail.data.tournament, detail.data.prizePool);
    assert.equal(shown, 0);
    assert.equal(advertisedGuarantee(detail.data.tournament), 0, 'the lobby quotes no guarantee');
    assert.equal(emptyPrizePoolText(detail.data.tournament, shown, String), NO_POOL_TEXT, 'the lobby header says so');
  } finally { await srv.stop(); }
});
