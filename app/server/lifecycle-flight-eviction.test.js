// BUG 1 (forensic audit): the idle eviction in index.js cleared a tournament flight after 45 s
// without viewers whenever it had no humans and was not a showcase flight it recognised. That
// wiped bot-only flights of events still being played and left them running with an empty
// flight forever. The room-side settlement of such a room is wired here too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { holdsActiveFlight } from './tournament-room-owner.js';

const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');

test('a flight of a room still in play is held', () => {
  const room = { winner: null, flights: [{ id: 'tourney-a', index: 1 }, { id: 'tourney-a-2', index: 2 }] };
  assert.equal(holdsActiveFlight(room, 'tourney-a-2'), true);
});

test('finished rooms, unknown rooms and other tables are not held', () => {
  assert.equal(holdsActiveFlight({ winner: { id: 1 }, flights: [{ id: 'tourney-a' }] }, 'tourney-a'), false);
  assert.equal(holdsActiveFlight(undefined, 'tourney-a'), false);
  assert.equal(holdsActiveFlight({ winner: null, flights: [{ id: 'tourney-a' }] }, 'tourney-b'), false);
  assert.equal(holdsActiveFlight({ winner: null }, 'tourney-a'), false);
});

test('the idle eviction never clears an active tournament flight', () => {
  assert.match(server, /import \{ TournamentRoomOwner, holdsActiveFlight \} from '\.\/tournament-room-owner\.js';/);
  assert.match(server, /else if \(!table\.humans\(\)\.length && !keepsShowcaseFlight\(table\)\s+&& !holdsActiveFlight\(TOURNAMENT_ROOMS\.get\(table\.cfg\.tournamentId\), id\)\) clearTable\(id\);/);
});

test('an empty room closes, paying its recorded finishes, only when no player is still owed', () => {
  const close = server.slice(server.indexOf('closeAbandoned: () => {'), server.indexOf('persistWinner: ({ playerId'));
  assert.ok(close.length > 0, 'closeAbandoned op is wired');
  assert.match(close, /if \(owedPlayers\.length\) \{[\s\S]*'tournament_hold'[\s\S]*return false;/, 'a human still owed holds the event');
  assert.match(close, /!rotation\.isBot\(/, 'rotation bots are not owed');
  assert.match(close, /UPDATE tournaments SET status='completed' WHERE id=\? AND status='running'/);
  assert.match(close, /deleteTournamentRoomState\(t\.id\)/);
  assert.match(close, /pauseChipEvent\(db, t\.id, LIVE_TABLES\)/, 'organizer chips are reconciled, not closed');
});

test('an event held for players still owed pays no deferred prize', () => {
  const close = server.slice(server.indexOf('closeAbandoned: () => {'), server.indexOf('persistWinner: ({ playerId'));
  const held = close.indexOf('return false;'), paid = close.indexOf('settleDeferredPrizes(t, room);');
  assert.ok(held > 0 && paid > held, 'prizes are paid only after the decision to hold');
  assert.equal(close.lastIndexOf('settleDeferredPrizes('), paid, 'and only once');
});

test('shutdown stops room maintenance with the final flush, before the live tables are dropped', () => {
  assert.match(server, /ROOM_OWNER\.flushAll\(\{ voidLiveHands: true, shutdown: true \}\)/);
});
