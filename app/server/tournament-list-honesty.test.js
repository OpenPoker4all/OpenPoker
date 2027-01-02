// Tournament list honesty (UX batch, December 2026): a dead "running" event never leads the list,
// the registration toast names Play Money chips, a paid event with nothing collected shows no
// "0.00" pool, seated counts separate players from bots, and the phone Marketplace folds its
// secondary sections.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as filters from '../src/lib/tournamentFilters.ts';
import { registrationAmountText } from '../src/lib/tournamentMoney.ts';
import { setAppLanguage } from '../src/lib/appLocale.ts';
import { advertisedGuarantee, advertisedPrizePool, emptyPrizePoolText, listedPrizePool, NO_POOL_TEXT, POOL_GROWS_TEXT } from '../src/lib/tournamentPrizes.ts';
import { prizeShown } from '../src/lib/mobileLobby.ts';
import { retainedDetail } from '../src/lib/lobbyDetail.ts';
import { seatedLabel } from '../src/lib/seatedLabel.ts';

const SRC = path.join(import.meta.dirname, '../src');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
const NOW = Date.parse('2026-12-20T12:00:00Z');
const HOUR = 3_600_000;
const at = (ms) => new Date(ms).toISOString();
const event = (id, status, startMs) => ({ id, status, start_at: at(startMs), name: id, buyin: 100, fee: 0 });

test('a running event older than 12 hours sorts after fresh running and upcoming events', () => {
  assert.equal(filters.STALE_RUNNING_AFTER_MS, 12 * HOUR);
  const events = [
    event('done', 'completed', NOW - 2 * HOUR),
    event('dead', 'running', NOW - 3 * 24 * HOUR),
    event('soon', 'registering', NOW + HOUR),
    event('live', 'running', NOW - HOUR),
    event('long', 'running', NOW - 13 * HOUR),
  ];
  const before = events.slice();
  assert.deepEqual(filters.orderTournamentLobby(events, NOW).map((t) => t.id), ['live', 'soon', 'long', 'dead', 'done']);
  assert.deepEqual(events, before, 'the input is not reordered');
});

test('a running event exactly at the limit still counts as fresh, and none is hidden', () => {
  const events = [event('soon', 'registering', NOW + HOUR), event('edge', 'running', NOW - 12 * HOUR)];
  assert.deepEqual(filters.orderTournamentLobby(events, NOW).map((t) => t.id), ['edge', 'soon']);
  const stale = [event('a', 'running', NOW - 40 * HOUR), event('b', 'running', NOW - 20 * HOUR)];
  assert.equal(filters.orderTournamentLobby(stale, NOW).length, 2);
});

test('the registration toast names Play Money chips and leaves other amounts as they were', () => {
  const play = { ruleset: 'play_mystery_battle', buyin: 30000, fee: 0 };
  // The app formats with the language chosen in it, not with the locale of the machine running the test.
  setAppLanguage('en');
  assert.equal(registrationAmountText(play, 30000), '30,000 Play Money chips');
  setAppLanguage('de');
  assert.equal(registrationAmountText(play, 30000), '30.000 Play Money chips');
  setAppLanguage('en');
  const legacy = { ruleset: null, buyin: 1000, fee: 100 };
  assert.equal(registrationAmountText(legacy, 1100), '11.00');
  assert.match(read('pages/Tournaments.tsx'), /registrationAmountText\(t, \(t\.buyin \+ t\.fee\)/);
});

test('a paid event with nothing collected shows its guarantee or that the pool grows, never 0.00', () => {
  const money = (n) => `M${n}`;
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 100, gtd: 0 }, 0, money), 'Grows as players register');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, gtd: 50000 }, 0, money), 'M50000 guaranteed');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0 }, 2000, money), null, 'a funded pool shows its amount');
  assert.equal(emptyPrizePoolText({ buyin: 0, fee: 0 }, 0, money), null, 'a freeroll keeps its own rule');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, mode: 'SATELLITE' }, 0, money), null, 'satellites pay seats');
  assert.equal(emptyPrizePoolText(null, 0, money), null);
  // An event nobody can enter any more never promises growth or a guarantee.
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 100, status: 'cancelled' }, 0, money), 'No prize pool');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, gtd: 50000, status: 'cancelled' }, 0, money), 'No prize pool');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, status: 'completed' }, 0, money), 'No prize pool');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, status: 'registering' }, 0, money), 'Grows as players register');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, status: 'running' }, 0, money), 'Grows as players register');
  // A bounty that takes the whole buy-in adds nothing to the regular pool, except on the GG engine, which splits it.
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 100, mode: 'BOUNTY', bounty: 1000 }, 0, money), 'Bounties only');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, mode: 'MYSTERY', bounty: 1500 }, 0, money), 'Bounties only');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, mode: 'BOUNTY', bounty: 500 }, 0, money), 'Grows as players register');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, mode: 'BOUNTY', bounty: 0 }, 0, money), 'Grows as players register');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, mode: 'BOUNTY', bounty: 1000, payout_curve: 'gg' }, 0, money), 'Grows as players register');
  assert.equal(emptyPrizePoolText({ buyin: 1000, fee: 0, mode: 'STANDARD', bounty: 1000 }, 0, money), 'Grows as players register');
  assert.match(read('components/tournaments/TournamentLobby.tsx'), /emptyPrizePoolText\(live, pool, financial\)/);
  assert.match(read('components/table/TournamentHud.tsx'), /emptyPrizePoolText\(tournament, tournament\.prizePool,/);
  // The panel beside the list explains an empty pool as the list row does, instead of showing 0.00.
  const list = read('components/tournaments/TournamentReferenceList.tsx');
  assert.match(list, /const note = emptyPrizePoolText\(t, prizePoolAmount\(t\), \(amount\) => eventMoney\(t, amount\)\);\s*return note \? <span className="tref-detail-prize-note">\{note\}<\/span> : <b>/);
  assert.match(list, /<small>Prize pool<\/small>\s*<DetailPool t=\{selected\} \/>/);
});

test('seated counts separate players from bots', () => {
  // The table's size stays in the label: a player choosing a table needs to see whether a seat is free.
  assert.equal(seatedLabel({ players: 5, bots: 2, seats: 9 }), '5/9 seated · 2 bots');
  assert.equal(seatedLabel({ players: 2, bots: 1, seats: 6 }), '2/6 seated · 1 bot');
  assert.equal(seatedLabel({ players: 4, bots: 0, seats: 9 }), '4/9 seated');
  assert.equal(seatedLabel({ players: 4, seats: 9 }), '4/9 seated');
  for (const file of ['pages/Lobby.tsx', 'components/mobile/MobileHome.tsx', 'components/home/ForYouRow.tsx']) {
    assert.match(read(file), /seatedLabel\(/, `${file} uses the shared label`);
    assert.doesNotMatch(read(file), /\/\{?\w*\.seats\}? seated|\{'seated'\}/, `${file} no longer hand-builds "x/y seated"`);
  }
});

test('the phone Marketplace folds secondary sections and keeps every section', () => {
  const page = read('pages/Marketplace.tsx');
  // The width is read when a section mounts: the module loads with the app, long before the page opens.
  assert.match(page, /const phoneWidth = \(\) => typeof window !== 'undefined' && !!window\.matchMedia\?\.\('\(max-width: 760px\)'\)\.matches;/);
  assert.match(page, /const \[startOpen\] = useState\(\(\) => !phoneWidth\(\)\);\s*return <details className="mp-fold" open=\{startOpen\}>/);
  const catalog = page.indexOf('id="marketplace-catalog"');
  const before = page.slice(page.indexOf('<main>'), catalog);
  assert.ok(catalog > 0, 'the catalog section is rendered');
  assert.equal(before.split('<InfoFold').length, before.split('</InfoFold>').length, 'the products and filters are never folded');
  assert.match(before, /<InfoFold title="Organizers, Creators and the Marketplace">\s*<div className="mp-explanation-grid">/, 'the long intro above the catalog folds on a phone');
  for (const part of ['<ContributorDirectory', '<ManagementPlugins', '<OrganizerBilling', '<SqueezePlugin', '<PlayMoneyPlugins', '<OrganizerChips', 'id="marketplace-how"', 'id="marketplace-publisher"', '<EcosystemShowcase', 'mp-faq']) {
    assert.ok(page.includes(part), `${part} is still rendered`);
  }
  assert.doesNotMatch(page, /OrganizerDiamonds|ClubDiamonds/, 'Diamonds live with the organizer, not in the Marketplace');
  assert.match(page, /closest\('details'\)/, 'a link into a closed section opens it first');
});

test('the desktop tournament list shows a dash, not a zero, for a paid event nobody has entered yet', () => {
  assert.match(read('components/tournaments/TournamentReferenceList.tsx'),
    /\{noPrizeYet\(t\) \? '—' : eventMoney\(t, prizePoolAmount\(t\)\)\}/);
  assert.match(read('components/tournaments/TournamentReferenceList.tsx'),
    /const noPrizeYet = \(t: any\) => freerollWithoutPool\(t, prizePoolAmount\(t\)\) \|\| emptyPrizePoolText\(t, prizePoolAmount\(t\), String\) !== null;/);
});

test('the seat label and the empty-pool line are translated in every language', async () => {
  const { lookupTranslation } = await import('../src/lib/i18nTemplate.ts');
  const screens = JSON.parse(read('lib/i18n-dict-screens.json'));
  const languages = Object.keys(screens.seated);
  assert.equal(languages.length, 30);
  for (const lang of languages) {
    for (const [table, numbers] of [[{ players: 4, seats: 9 }, ['4', '9']], [{ players: 2, bots: 1, seats: 6 }, ['2', '6', '1']], [{ players: 5, bots: 2, seats: 9 }, ['5', '9', '2']]]) {
      const text = lookupTranslation(screens, seatedLabel(table), lang);
      assert.ok(text, `${lang} has "${seatedLabel(table)}"`);
      assert.deepEqual(text.match(/\d+/g), numbers, `${lang} keeps the numbers of "${seatedLabel(table)}" in order`);
    }
    assert.ok(screens[POOL_GROWS_TEXT]?.[lang], `${lang} has "${POOL_GROWS_TEXT}"`);
  }
});

test('a cancelled event shows no prize, whatever guarantee or entries its row still carries', () => {
  // As the list sends it: an underfilled event is cancelled with its guarantee still on the row.
  const row = { status: 'cancelled', buyin: 1000, fee: 100, gtd: 100_000, entrants: 2 };
  assert.equal(listedPrizePool(row), 0);
  assert.equal(listedPrizePool({ ...row, prizePool: 100_000 }), 0, 'also when the server sends its own figure');
  assert.equal(emptyPrizePoolText(row, listedPrizePool(row), String), NO_POOL_TEXT);
  assert.deepEqual(prizeShown(row), { kind: 'none' }, 'the phone row shows a dash');
  assert.deepEqual(prizeShown({ ...row, mode: 'SATELLITE' }), { kind: 'none' }, 'a cancelled satellite awards no ticket');
  assert.deepEqual(prizeShown({ ...row, chip_economy: 1 }), { kind: 'none' });
  assert.equal(emptyPrizePoolText({ ...row, mode: 'SATELLITE' }, 0, String), NO_POOL_TEXT, 'never "0.00" for a cancelled satellite');
  assert.equal(emptyPrizePoolText({ status: 'cancelled', buyin: 0, fee: 0, mode: 'SATELLITE' }, 0, String), NO_POOL_TEXT);
  assert.equal(advertisedPrizePool({ status: 'cancelled' }, 5000), 0);
  assert.equal(advertisedGuarantee(row), 0, 'and it guarantees nothing');

  // Every other status keeps the figure it had.
  for (const status of ['registering', 'running', 'completed']) {
    assert.equal(listedPrizePool({ ...row, status }), 100_000, status);
    assert.equal(advertisedPrizePool({ status }, 5000), 5000, status);
    assert.equal(advertisedGuarantee({ ...row, status }), 100_000, status);
    assert.deepEqual(prizeShown({ ...row, status }), { kind: 'money', amount: 100_000 }, status);
  }
  assert.equal(listedPrizePool({ status: 'registering', buyin: 1000, entrants: 3 }), 3000);
  assert.equal(listedPrizePool({ status: 'registering', buyin: 1000, entrants: 4, payout_curve: 'gg', mode: 'BOUNTY' }), 2000, 'half of a GG bounty buy-in is the bounty');
  assert.equal(emptyPrizePoolText({ status: 'registering', buyin: 0, fee: 0 }, 0, String), null, 'a freeroll is still left to its own rule');

  // The list, the lobby header and the Prizes tab all go through the same rule.
  const list = read('components/tournaments/TournamentReferenceList.tsx');
  assert.match(list, /const prizePoolAmount = listedPrizePool;/);
  assert.equal(advertisedGuarantee({ status: 'registering' }), 0);
  assert.equal(advertisedGuarantee(null), 0);
  // The GTD tag on the row, the "Guaranteed" mark, the Guarantee and Overlay rows and the Guarantees total.
  assert.doesNotMatch(list, /\.gtd\b/, 'the list quotes a guarantee only through the shared rule');
  assert.match(list, /\{advertisedGuarantee\(t\) > 0 && <small className="tref-prize-gtd">\{eventMoney\(t, advertisedGuarantee\(t\)\)\} GTD<\/small>\}/);
  assert.match(list, /\{advertisedGuarantee\(selected\) > 0 && <em>\{eventMoney\(selected, advertisedGuarantee\(selected\)\)\} guaranteed<\/em>\}/);
  assert.match(list, /reduce\(\(n, t\) => n \+ advertisedGuarantee\(t\) \* /);
  const lobby = read('components/tournaments/TournamentLobby.tsx');
  assert.match(lobby, /const pool = advertisedPrizePool\(live, d\?\.prizePool \?\? /);
  assert.match(lobby, /const guarantee = advertisedGuarantee\(live\);/);
  assert.match(lobby, /<dd>\{guarantee \? financial\(guarantee\) : '—'\}<\/dd>/, 'no guarantee is quoted either');
  assert.match(read('components/tournaments/TournamentLobbyPanels.tsx'), /if \(d\.tournament\.status === 'cancelled'\) return <p className="tl-empty">\{NO_POOL_TEXT\}<\/p>;/);
});

test('the lobby drops a detail it read before the event changed state', () => {
  const detail = { tournament: { id: 'a', status: 'registering' }, prizePool: 100_000 };
  assert.equal(retainedDetail(detail, { id: 'a', status: 'registering' }), detail, 'the same event in the same state keeps its detail while the next one loads');
  assert.equal(retainedDetail(detail, { id: 'a', status: 'cancelled' }), null, 'a cancelled event is not shown with the prize and guarantee it had while open');
  assert.equal(retainedDetail({ tournament: { id: 'a', status: 'cancelled' } }, { id: 'a', status: 'registering' }), null, 'nor a reopened event with the empty pool of its cancelled run');
  assert.equal(retainedDetail(detail, { id: 'b', status: 'registering' }), null);
  assert.equal(retainedDetail(null, { id: 'a', status: 'registering' }), null);
  assert.match(read('components/tournaments/TournamentLobby.tsx'), /setD\(\(previous\) => retainedDetail\(previous, t\)\);/);
});

test('both list fallbacks respect the format, reloads and the guarantee floor', () => {
  const event = { entrants: 4, buyin: 1000, fee: 100, gtd: 4200 };
  for (const [row, amount] of [[event, 4400], [{...event, reload_pool: 300}, 4700],
    [{...event, payout_curve:'gg', extra_prize_pool: 1000}, 5000],
    [{...event, payout_curve:'gg', extra_prize_pool: 100}, 4200],
    [{...event, prizePool: 6000}, 6000]]) {
    assert.equal(listedPrizePool(row), amount);
    assert.deepEqual(prizeShown(row), { kind: 'money', amount });
  }
});

test('tournament editor fits the viewport and marks the funded guarantee as locked', () => {
  const admin = read('pages/Admin.tsx');
  const css = read('admin-overview.css');
  assert.match(admin, /editing.kind === 'tourney'.*tournament-editor/);
  assert.match(admin, /disabled=\{f === 'gtd' && guaranteeLocked\}/);
  assert.match(css, /\.modal\.tournament-editor[^{]*\{[^}]*calc\(100vw - 24px\)/);
  assert.match(css, /\.tournament-editor \.admin-form\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
});
