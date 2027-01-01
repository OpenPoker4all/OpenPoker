// App tour review (29 December 2026): amounts, states and labels that read wrong on the phone and desktop screens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { playMoney, signedMoney, tableAmountKind, finishMoneyText } from '../src/lib/tournamentMoney.ts';
import { signedAmount } from '../src/lib/signedAmount.ts';
import { tablePrizeText, minCashText } from '../src/lib/tournamentPrizes.ts';
import { seatBountyLabel } from '../src/lib/seatBounty.ts';
import { battleGroups, battleTopEvents } from '../src/lib/battleLobby.ts';
import { phaseOf, registrationOpen } from '../src/lib/tournamentFilters.ts';
import { eventClock } from '../src/lib/mobileLobby.ts';
import { lateRegistrationValue } from '../src/lib/lateRegistration.ts';
import { tableTitleLine } from '../src/lib/tableTitleLine.ts';
import { columnsFor } from '../src/lib/lobbyFilters.ts';
import { previewSeats } from '../src/lib/lobbyPreview.ts';
import { countText } from '../src/lib/countText.ts';
import { vipProgress, xpToNextLevel } from '../src/lib/accountHub.ts';
import { eloLadder } from './elo-ladder.js';
import { dailyGiftOpen } from './welcome-bonus.js';
import { hasWholeChips } from './chip-units.js';

const source = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const cents = { walletKind: 'play_money', tournament: { wholeChips: false } };
const whole = { walletKind: 'play_money', tournament: { wholeChips: true } };

test('a table shows hundredths as Play Money and whole Play Money with the unit', () => {
  const pool = { payouts: [], prizePool: 137_976 };
  assert.equal(tablePrizeText(pool, tableAmountKind(cents), playMoney), '1,379.76');
  assert.equal(tablePrizeText(pool, tableAmountKind(whole), playMoney), '137,976 Play Money');
  assert.equal(seatBountyLabel({ bounty: 500 }, tableAmountKind(cents), playMoney), '5.00');
  assert.equal(seatBountyLabel({ bounty: 500 }, tableAmountKind(whole), playMoney), '500');
});

test('an organizer event is whole Cash Chips, not a hundredth of them', () => {
  const organizer = { walletKind: 'organizer_chips', tournament: { wholeChips: true } };
  assert.equal(tablePrizeText({ payouts: [], prizePool: 4000 }, 'organizer_chips', playMoney), '4,000 Cash Chips');
  assert.equal(finishMoneyText(null, { chipEconomy: true }, 4000), '4,000 Cash Chips');
  assert.equal(finishMoneyText(organizer, {}, 4000), '4,000 Cash Chips');
  assert.equal(finishMoneyText(whole, {}, 4000), '4,000 Play Money');
  assert.equal(finishMoneyText(cents, { playChips: true }, 4000), '40.00');
});

test('a server without the unit flag keeps what the table showed before', () => {
  assert.equal(tableAmountKind({ walletKind: 'play_money', tournament: {} }), 'play_money');
  assert.equal(tableAmountKind({ walletKind: 'organizer_chips', tournament: null }), 'organizer_chips');
  assert.equal(tableAmountKind(null), undefined);
});

test('the live table sends its unit from the same rule as the event list', () => {
  const table = readFileSync(new URL('./table.js', import.meta.url), 'utf8');
  assert.match(table, /wholeChips: hasWholeChips\(\{ \.\.\.this\.cfg, payout_curve: this\.tournament\.payoutCurve \}\)/);
  assert.equal(hasWholeChips({ play_money: 1, payout_curve: 'gg' }), true);
  assert.equal(hasWholeChips({ play_money: 1, payout_curve: undefined }), false);
  assert.equal(hasWholeChips({ chip_economy: 1 }), true);
});

test('a ledger amount has one sign, and zero has none', () => {
  assert.equal(signedMoney(-2000), '-20.00');
  assert.deepEqual(signedAmount(-2000, playMoney), { text: '-20.00', tone: 'down' });
  assert.deepEqual(signedAmount(2000, playMoney), { text: '+20.00', tone: 'up' });
  assert.deepEqual(signedAmount(0, playMoney), { text: '0.00', tone: 'flat' });
});

test('no minimum cash is shown while nothing can be won', () => {
  assert.equal(minCashText([{ place: 1, amount: 0 }, { place: 2, amount: 0 }], String), null);
  assert.equal(minCashText([{ place: 1, amount: 90 }, { place: 2, amount: 60 }], String), '60');
  assert.equal(minCashText([{ place: 1, amount: 0, ticket: 'Main' }], String), 'Main ticket');
});

test('Battle tiles group equal prices, not equal numbers, and never promise 0', () => {
  const events = [
    { id: 'whole', ruleset: 'play_mystery_battle', buyin: 100, fee: 0, gtd: 5000, entrants: 3 },
    { id: 'cents', buyin: 100, fee: 0, gtd: 0, prize_pool: 0, entrants: 0 },
  ];
  const groups = battleGroups(events);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => [g.buyin, g.upTo]), [['1.00', null], ['100', '5K']]);
  assert.deepEqual(battleTopEvents([...events].reverse()).map((e) => e.id), ['whole', 'cents']);
});

test('registration is closed everywhere once the event is in the money', () => {
  const now = Date.parse('2026-12-29T01:00:00Z');
  const running = { status: 'running', start_at: '2026-12-29T00:00:00Z', late_reg: 90 };
  assert.equal(registrationOpen(running, now), true);
  assert.equal(registrationOpen({ ...running, itm_closed: 1 }, now), false);
  assert.equal(phaseOf({ ...running, itm_closed: 1 }, now), 'running');
  assert.equal(eventClock({ ...running, itm_closed: 1 }, now).tone, 'run');
  assert.equal(registrationOpen({ ...running, late_reg: 30 }, now), false);
  assert.equal(registrationOpen({ ...running, status: 'completed' }, now), false);
  assert.equal(registrationOpen({ ...running, late_reg: 0, status: 'registering', start_at: '2026-12-29T02:00:00Z' }, now), true);
});

test('the Info tab says late registration is closed when it is', () => {
  const late = { endsAt: 1000, closesAtLevel: 11, full: false };
  const value = (patch, status = 'running') => lateRegistrationValue({ ...late, ...patch }, status, () => '01:27');
  assert.equal(value({ open: false }), 'Closed');
  assert.equal(value({ open: true }), 'Until 01:27 (Level 11)');
  assert.equal(value({ open: false, full: true }), 'Until 01:27 (Level 11)');
  assert.equal(value({ open: false }, 'registering'), 'Until 01:27 (Level 11)');
  assert.equal(value({ open: false, endsAt: null }), 'None');
});

test('a table title has no dollar sign', () => {
  assert.equal(tableTitleLine({ name: 'Bounty Hunters $30K', sb: 10, bb: 20 }, 'play_money', String), 'Bounty Hunters 30K · Blinds 10 | 20 · Table 1');
});

test('Fast Fold has no column for a feature that does not exist', () => {
  assert.ok(!columnsFor('rush').includes('pros'));
});

test('the lobby preview draws only the chairs the table has', () => {
  assert.equal(previewSeats([], 6, 3).length, 3);
  assert.equal(previewSeats([], 6, 9).length, 6);
  assert.equal(previewSeats([], 6).length, 6);
});

test('counts read as English', () => {
  assert.equal(countText(1, 'vote'), '1 vote');
  assert.equal(countText(0, 'vote'), '0 votes');
  assert.equal(countText(2, 'activity type'), '2 activity types');
});

test('profile and OpenPlayers Pass use one XP curve', () => {
  assert.equal(xpToNextLevel(600, 1), 600);
  assert.equal(xpToNextLevel(0, 2), 4800);
  assert.equal(xpToNextLevel(4800 + 2400, 2), 2400);
  assert.match(source('pages/Extras.tsx'), /vipProgress\(xp, vipLevel\)/);
  assert.doesNotMatch(source('pages/Extras.tsx'), /% 6000|Every 1,000 XP/);
});

function eloDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT,avatar TEXT,vip_level INTEGER,elo INTEGER DEFAULT 1000,deleted_at TEXT,banned INTEGER DEFAULT 0);
    CREATE TABLE elo_ratings(user_id INTEGER,game TEXT,elo INTEGER,PRIMARY KEY(user_id,game));
    CREATE TABLE play_rotation_bots(position INTEGER PRIMARY KEY,user_id INTEGER);`);
  const user = db.prepare('INSERT INTO users(id,nick,elo) VALUES(?,?,?)');
  const rating = db.prepare('INSERT INTO elo_ratings VALUES(?,?,?)');
  for (let id = 1; id <= 60; id++) { user.run(id, `P${String(id).padStart(2, '0')}`, 2000 - id); rating.run(id, 'holdem', 2000 - id); }
  user.run(61, 'NeverPlayed', 1000);
  return db;
}

test('a rated player outside the top 50 has a real rank, and unplayed accounts are not rated', () => {
  const db = eloDb();
  const all = eloLadder(db, { game: null, userId: 60 });
  assert.equal(all.leaders.length, 50);
  assert.equal(all.rank, 60);
  assert.equal(all.rated, 60);
  assert.equal(eloLadder(db, { game: null, userId: 61 }).rank, null);
  const holdem = eloLadder(db, { game: 'holdem', userId: 55 });
  assert.deepEqual([holdem.rank, holdem.rated], [55, 60]);
  assert.deepEqual(eloLadder(db, { game: 'omaha', userId: 55 }), { leaders: [], rated: 0, rank: null });
});

test('players with the same rating are ranked in the order the ladder lists them', () => {
  const db = eloDb();
  db.exec('UPDATE users SET elo=1500');
  const { leaders } = eloLadder(db, { game: null, userId: 3 });
  assert.equal(leaders[2].id, 3);
  assert.equal(eloLadder(db, { game: null, userId: 3 }).rank, 3);
  // A bot with the same rating comes after every person.
  db.exec('INSERT INTO play_rotation_bots VALUES(1,3)');
  assert.equal(eloLadder(db, { game: null, userId: 3 }).rank, 60);
  assert.equal(eloLadder(db, { game: null, userId: 4 }).rank, 3);
  assert.ok(eloLadder(db, { game: null, userId: 3 }).leaders.every((p) => !p.isBot));
});

test('the daily welcome gift ends after the first week', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  assert.equal(dailyGiftOpen('2026-12-29 11:00:00', now), true);
  assert.equal(dailyGiftOpen('2026-12-22 12:00:01', now), true);
  assert.equal(dailyGiftOpen('2026-12-22 12:00:00', now), false);
  assert.equal(dailyGiftOpen(null, now), false);
});

test('account pages do not light up the Poker tab, and slots light up Slots', () => {
  for (const page of ['Cashier', 'Admin', 'MyPage', 'Elo', 'Honeymoon', 'Credits', 'Extras', 'Promotions', 'Rewards', 'Ocean']) {
    assert.doesNotMatch(source(`pages/${page}.tsx`), /activeTop="poker"/, page);
  }
  assert.match(source('casino/ui/GameStage.tsx'), /activeTop=\{[^}]*'slots'[^}]*\}/);
});

test('Diamonds are not advertised as tradable', () => {
  assert.doesNotMatch(source('components/mypage/WalletPane.tsx'), /Diamonds are available through Marketplace/);
  assert.doesNotMatch(source('components/QuickMenu.tsx'), /Trade in Marketplace/);
});

test('server times are read as UTC and shown on the device clock', async () => {
  const { serverDate, localMinute, localClock, localDay } = await import('../src/lib/serverTime.ts');
  assert.equal(serverDate('2026-12-28 23:39:07').toISOString(), '2026-12-28T23:39:07.000Z');
  assert.equal(serverDate('2026-12-28 23:39:07.123').toISOString(), '2026-12-28T23:39:07.123Z');
  assert.equal(serverDate('2026-12-28T23:39:07.000Z').toISOString(), '2026-12-28T23:39:07.000Z');
  assert.equal(serverDate('2026-12-29T01:39:07+02:00').toISOString(), '2026-12-28T23:39:07.000Z');
  const { execFileSync } = await import('node:child_process');
  const shown = execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { localMinute } from ${JSON.stringify(new URL('../src/lib/serverTime.ts', import.meta.url).href)}; console.log(localMinute('2026-12-28 23:39:07'))`],
    { env: { ...process.env, TZ: 'Europe/Bucharest' }, encoding: 'utf8' }).trim();
  assert.equal(shown, '2026-12-29 01:39');
  assert.equal(localMinute('not a time'), 'not a time');
  assert.equal(localMinute(null), '');
  assert.equal(`${localDay('2026-12-28 23:39:07')} ${localClock('2026-12-28 23:39:07')}`, localMinute('2026-12-28 23:39:07'));
});

test('hand history says which hands use whole chips, and keeps them out of the Play Money net', async () => {
  const { handForViewer } = await import('./hand-history.js');
  const { handResult, playMoneyNet } = await import('../src/lib/handResult.ts');
  const row = (extra) => ({ id: 1, players: JSON.stringify([{ id: 7, seat: 0, cards: [], totalBet: 500 }]), result: '{}', actions: '[]', meta: '{}', pot: 1000, board: '', ...extra });
  assert.equal(handForViewer(row({}), 7).wholeChips, false);
  assert.equal(handForViewer(row({ tournament_id: 't1' }), 7).wholeChips, true);
  assert.equal(handForViewer(row({ meta: '{"wholeChips":true}' }), 7).wholeChips, true);
  assert.equal(handForViewer(row({ whole_chips: 1 }), 7).wholeChips, true);
  const me = { id: 7, nick: 'Me' };
  const hand = (paid, won, wholeChips = false) => ({ wholeChips, players: [{ id: 7, totalBet: paid }], result: { winners: won ? [{ id: 7, amount: won }] : [] } });
  assert.deepEqual(handResult(hand(500, 900), me), { net: 400, label: 'Won' });
  assert.deepEqual(handResult(hand(500, 0), me), { net: -500, label: 'Lost' });
  assert.deepEqual(handResult(hand(500, 500), me), { net: 0, label: 'Even' });
  assert.deepEqual(handResult(hand(0, 0), me), { net: 0, label: 'Folded' });
  assert.equal(playMoneyNet([hand(500, 900), hand(20000, 0, true)], me), 400);
});

test('tournament ledger lines have readable categories', async () => {
  const { transactionLabel } = await import('../src/lib/transactionLabel.ts');
  assert.equal(transactionLabel('tourney_buyin'), 'Tournament buy-in');
  assert.equal(transactionLabel('tourney_refund'), 'Tournament refund');
});

test('a Fast Fold pool says how many of its players are bots', async () => {
  const { buildRushPools } = await import('./rush-lobby.js');
  const table = (id, players, bots) => ({ id, game: 'rush', category: 'rush', sb: 500, bb: 1000, seats: 6, min_buyin: 1, max_buyin: 2, players, bots, wait: 0 });
  const [pool] = buildRushPools([table('a', 3, 3), table('b', 4, 2)], { handsByTable: new Map(), groupWait: () => 0 });
  assert.deepEqual([pool.players, pool.bots], [7, 5]);
});

test('phone table chips keep the table number', async () => {
  const { shortTableName } = await import('../src/lib/phoneTables.ts');
  assert.equal(shortTableName('NLH Diamond 01'), 'Diamond 01');
  assert.equal(shortTableName('Short Deck Gold 06'), 'Gold 06');
  assert.equal(shortTableName('Friday Club'), 'Friday Club');
  assert.equal(shortTableName('PLO'), 'PLO');
});

test('the table title and felt show the event name without a dollar sign', () => {
  const page = source('pages/TablePage.tsx');
  assert.match(page, /tt-title-name' : 'name'\}>\{playName\(state\?\.name\)/);
  assert.match(page, /<b>OpenPlayers<\/b><span>\{playName\(state\?\.name\)\}/);
});
