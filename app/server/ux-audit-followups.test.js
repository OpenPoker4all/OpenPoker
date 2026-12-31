// Leftovers from the 18 December UX audit: "$" on Play Money, freerolls advertising a zero prize
// pool, admin failures under success titles, the Hand History card and the phone intro's Skip pill.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(import.meta.dirname, '../src');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');

test('the "tournament started" toast names the Play Money event without "$"', async () => {
  const { isTournamentStarted, tournamentStartedToast } = await import('../src/lib/tournamentStartedToast.ts');
  const evt = { type: 'tournament_started', id: 'wsop-express-2', name: 'Live Series $30K', tableId: 'tt-1', index: 2 };
  assert.ok(isTournamentStarted(evt));
  assert.ok(!isTournamentStarted({ type: 'tournament_started', id: 'x' }));
  assert.deepEqual(tournamentStartedToast(evt), {
    kind: 'reward', title: 'Your tournament started', body: 'Live Series 30K · Table 2', link: '/table/tt-1', linkLabel: 'Go to table',
  });
  assert.equal(tournamentStartedToast({ ...evt, name: undefined, index: 1 }).body, 'Tournament');
});

test('the unregister toast uses the Play Money event name too', () => {
  assert.match(read('pages/Tournaments.tsx'), /title: 'Unregistered', body: playName\(t\.name\)/);
});

test('OpenPlayers.TV tiles print Play Money cash amounts and event names without "$"', async () => {
  const { tvAmount, tvStatus } = await import('../src/lib/tvTable.ts');
  assert.equal(tvAmount('cash', 3_000_000), '30K');
  assert.equal(tvAmount('cash', 50), '0.50');
  assert.equal(tvAmount('cash', 125_000), '1,250');
  assert.equal(tvStatus({ kind: 'cash', street: 'flop', pot: 900 }), 'Flop · Pot 9.00');
  assert.match(read('components/home/TvLiveTable.tsx'), /<b>\{playName\(table\.event \|\| table\.name\)\}<\/b>/);
});

test('a freeroll with nothing guaranteed or pooled has no prize pool to show', async () => {
  const { freerollWithoutPool } = await import('../src/lib/tournamentPrizes.ts');
  assert.equal(freerollWithoutPool({ buyin: 0, fee: 0 }, 0), true);
  assert.equal(freerollWithoutPool({ buyin: 0, fee: 0, mode: 'STANDARD' }, undefined), true);
  assert.equal(freerollWithoutPool({ buyin: 0, fee: 0 }, 200_000), false, 'a guaranteed freeroll keeps its pool');
  assert.equal(freerollWithoutPool({ buyin: 1000, fee: 100 }, 0), false, 'a paid event with no entries yet still has a pool');
  assert.equal(freerollWithoutPool({ buyin: 0, fee: 0, mode: 'SATELLITE' }, 0), false, 'satellites pay seats');
  assert.equal(freerollWithoutPool({ buyin: null, fee: null }, 0), false, 'an unknown entry fee is not a freeroll');
  assert.equal(freerollWithoutPool(null, 0), false);
});

test('tournament list, detail, lobby, prize tab and table hide a freeroll\'s empty pool', async () => {
  const list = read('components/tournaments/TournamentReferenceList.tsx');
  assert.match(list, /const noPrizeYet = \(t: any\) => freerollWithoutPool\(t, prizePoolAmount\(t\)\) \|\| /, 'a freeroll with no pool still counts as no prize yet');
  assert.match(list, /\{noPrizeYet\(t\) \? '—' : eventMoney\(t, prizePoolAmount\(t\)\)\}/);
  assert.match(list, /\{!freerollWithoutPool\(selected, prizePoolAmount\(selected\)\) && <div className="tref-detail-prize">/);
  const lobby = read('components/tournaments/TournamentLobby.tsx');
  assert.match(lobby, /const pool = advertisedPrizePool\(live, d\?\.prizePool \?\? /);
  assert.match(lobby, /\{live\.mode === 'SATELLITE' && !cancelled \? <><small>Prize Pool<\/small><b>\{formatSatelliteTicket\(/);
  assert.match(lobby, /: !freerollWithoutPool\(live, pool\) && <><small>Prize Pool<\/small>\{emptyPool \? <small>\{emptyPool\}<\/small> : <b>\{financial\(pool\)\}<\/b>\}<\/>\}/);
  assert.match(read('components/tournaments/TournamentLobbyPanels.tsx'), /if \(freerollWithoutPool\(d\.tournament, advertisedPrizePool\(d\.tournament, d\.prizePool\)\) && !d\.mysteryPool\) return <p className="tl-empty">This freeroll has no prize pool\.<\/p>;/);
  assert.match(read('components/table/TournamentHud.tsx'), /\{!freerollWithoutPool\(tournament, tournament\.prizePool\) && <div className=\{tickets/);
  assert.match(read('pages/TablePage.tsx'), /\{freerollWithoutPool\(state\.tournament, state\.tournament\.prizePool\) \? '' : ` · Prize \$\{tablePrizeText\(/);
  const { infoBoxRows } = await import('../src/lib/tournamentInfoBox.ts');
  const free = infoBoxRows({ buyin: 0, fee: 0, prizePool: 0, payouts: [{ place: 1, amount: 0 }], playersLeft: 12 }, 0, 'play_money', String);
  assert.deepEqual([free.prizeLabel, free.prize], ['Prize pool', '—']);
  const paid = infoBoxRows({ buyin: 100, fee: 10, prizePool: 0, payouts: [], playersLeft: 12 }, 0, 'play_money', String);
  assert.deepEqual([paid.prizeLabel, paid.prize], ['Prize pool', '0 Play Money']);
});

test('a failed admin action is titled as a failure, never with its success label', async () => {
  const { actionFailedToast, reconcileFailure } = await import('../src/lib/adminActionToast.ts');
  assert.deepEqual(actionFailedToast('Membership granted', new Error('Club not found')), { kind: 'error', title: 'Action failed', body: 'Club not found' });
  assert.deepEqual(actionFailedToast('Membership granted', null), { kind: 'error', title: 'Action failed', body: 'Membership granted did not complete.' });
  for (const file of ['AdminCasino', 'AdminCreators', 'AdminNervixPay', 'AdminOrganizers', 'AdminPlayerDrawer', 'AdminStuckFlows']) {
    const src = read(`components/${file}.tsx`);
    assert.doesNotMatch(src, /kind: 'error', title: label\b/, file);
    assert.match(src, /toast\(actionFailedToast\(label, e\)\)/, file);
  }
  assert.equal(reconcileFailure({ ok: true, creatorSettled: 2, clubSettled: 1, creatorError: null, clubError: null }), null);
  assert.equal(
    reconcileFailure({ ok: false, creatorSettled: 0, clubSettled: 1, creatorError: 'Creator reconciliation failed', clubError: null }),
    'Creator reconciliation failed. Creator orders settled: 0 · Club orders settled: 1',
  );
  const nervix = read('components/AdminNervixPay.tsx');
  assert.match(nervix, /const failure = reconcileFailure\(res\);\s*if \(failure\) throw new Error\(failure\);/);
  assert.doesNotMatch(nervix, /kind: res\.ok \? 'success' : 'info'/);
});

test('closing a live table from the admin overview reports a refused close as a failure', () => {
  const admin = read('pages/Admin.tsx');
  const at = admin.indexOf('api.admin.closeLiveTable(l.id)');
  const close = admin.slice(at - 60, admin.indexOf('}>Close</button>', at));
  assert.match(close, /try \{\s*await api\.admin\.closeLiveTable\(l\.id\);\s*await loadAll\(\); toast\(\{ kind: 'info', title: 'Table closed'/, 'success is only said after the answer');
  // The shared request throws on every answer that is not a success.
  const api = read('lib/api.ts');
  assert.match(api, /closeLiveTable: \(id: string\) => request<\{ ok: true \}>\(`\/api\/admin\/live\/\$\{encodeURIComponent\(id\)\}\/close`, \{ method: 'POST' \}\)/);
  assert.match(api, /async function request<[\s\S]{0,1500}if \(!res\.ok\) \{[\s\S]{0,500}throw err;/);
  assert.match(close, /toast\(\{ kind: 'error', title: 'Close failed', body: e\.message \}\)/);
});

test('the Hand History card promises only what Hand History shows', () => {
  // /hand-history is PokerCraft: a list of recent hands (board, pot, result, winner), no replay.
  assert.doesNotMatch(read('pages/PokerCraft.tsx'), /Replay/);
  const feed = read('components/home/HomeFeed.tsx');
  assert.doesNotMatch(feed, /Replay every hand/);
  assert.match(feed, /label: 'Hand History', sub: 'Your recent hands and results', to: '\/hand-history'/);
  const screens = JSON.parse(read('lib/i18n-dict-screens.json'));
  assert.equal(screens['Replay every hand you played'], undefined, 'no orphaned translation');
  const entry = screens['Your recent hands and results'];
  assert.ok(entry, 'the new label is translated');
  assert.deepEqual(Object.keys(entry).sort(), Object.keys(screens['Two boards when you are all-in']).sort());
  for (const [lang, text] of Object.entries(entry)) assert.doesNotMatch(text, /Replay|Revezi|erneut|Rejouez|Repite|リプレイ|回放/i, lang);
});

test('on screens the portrait card fills, the Skip pill fits beside "Explore on GitHub"', () => {
  // The card is filled (cropped at the bottom) up to this width / height; its button then sits on the pill's row.
  assert.match(read('components/splash/LoadingScreen.tsx'), /FILL_TALL_MAX = 0\.6;/);
  const css = read('loading-screen.css');
  assert.match(css, /@media \(max-aspect-ratio: 3\/5\) \{\s*\.ls-skip \{[^}]*width: min-content;[^}]*\}/);
});
