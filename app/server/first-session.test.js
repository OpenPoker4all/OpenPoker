// First-session honesty: Home only says "Jump back in" for a table the player actually
// sat at, promotions make no real-prize claims, and Sunday Crown is found from the lobby.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PROMO_CARDS, homeSeat } from '../src/lib/homeContent.ts';
import { ENTRIES_CHANGED_EVENT, announceEntriesChanged, linkedTournamentId, routeWithoutTournament, crownCountdownLabel, crownSeatsLabel, crownTournamentPath, pickNetworkCrown } from '../src/lib/crownSpotlight.ts';

const SRC = path.resolve(import.meta.dirname, '../src');
const table = (id, over = {}) => ({ id, game: 'holdem', players: 3, seats: 6, running: true, avgPot: 10, ...over });
const HOUR = 3_600_000;

test('Home returns the player to the table they last sat at while it has a free seat', () => {
  const tables = [table('busy', { players: 5 }), table('mine', { players: 2 })];
  assert.deepEqual(homeSeat(tables, { id: 'mine', at: 1 }), { table: tables[1], recent: true });
});

test('Home labels a suggestion as a suggestion when there is no usable recent table', () => {
  const tables = [table('busy', { players: 5 }), table('quiet', { players: 1 })];
  assert.deepEqual(homeSeat(tables, null), { table: tables[0], recent: false });
  // The last table is full, private or gone: suggest instead of pretending to return.
  assert.equal(homeSeat([...tables, table('full', { players: 6 })], { id: 'full', at: 1 }).recent, false);
  assert.equal(homeSeat(tables, { id: 'closed', at: 1 }).recent, false);
  assert.equal(homeSeat([table('priv', { private: true })], { id: 'priv', at: 1 }), null);
  assert.equal(homeSeat([], null), null);
});

test('the phone Home card says Jump back in only for a recent table', () => {
  const home = fs.readFileSync(path.join(SRC, 'components/mobile/MobileHome.tsx'), 'utf8');
  assert.match(home, /recent \? 'Jump back in' : 'Open seat now'/);
});

test('Play Money promotions never promise real prizes', () => {
  for (const card of PROMO_CARDS) {
    assert.doesNotMatch(`${card.title} ${card.sub}`, /real (prize|money|cash)/i, card.key);
  }
});

test('the network spotlight picks the next open edition, then a running one the player is in', () => {
  const now = Date.parse('2026-12-18T02:00:00Z');
  const edition = (id, startAt, status = 'registering', registered = false) => ({ id, startAt, status, registered, entrants: 0, maxPlayers: 100, clubInvite: 'i-' + id, name: 'Sunday Crown', club: { ownerId: 2, ownerNick: 'Host', slug: 'host', name: 'Host Club', url: 'https://host.example' } });
  assert.equal(pickNetworkCrown([], now), null);
  assert.equal(pickNetworkCrown([edition('late', '2026-12-27T18:00:00Z'), edition('next', '2026-12-20T18:00:00Z')], now).id, 'next');
  // Registration closes at the start: a past registering edition is not offered.
  assert.equal(pickNetworkCrown([edition('past', '2026-12-17T18:00:00Z')], now), null);
  assert.equal(pickNetworkCrown([edition('live', '2026-12-17T18:00:00Z', 'running', true)], now).id, 'live');
  // Sunday Crown is private with no late registration: outsiders can neither watch nor join a running edition.
  assert.equal(pickNetworkCrown([edition('live', '2026-12-17T18:00:00Z', 'running')], now), null);
});

test('the spotlight never offers to watch a private final', () => {
  const spotlight = fs.readFileSync(path.join(SRC, 'components/CrownSpotlight.tsx'), 'utf8');
  assert.doesNotMatch(spotlight, /Watch the final/);
});

test('countdown and seats read naturally', () => {
  assert.equal(crownCountdownLabel(2 * 24 * HOUR + 16 * HOUR + 59_000), '2d 16h');
  assert.equal(crownCountdownLabel(3 * HOUR + 12 * 60_000), '3h 12m');
  assert.equal(crownCountdownLabel(12 * 60_000 + 5_000), '13m');
  assert.equal(crownCountdownLabel(20_000), '1m');
  assert.equal(crownCountdownLabel(0), 'now');
  assert.equal(crownSeatsLabel(0, 100), 'Be the first to register · 100 seats');
  assert.equal(crownSeatsLabel(1, 100), '1 of 100 registered');
  assert.equal(crownSeatsLabel(100, 100), 'Full · 100 of 100 registered');
});

test('the spotlight opens the existing invitation path', () => {
  assert.equal(crownTournamentPath({ id: 'home-t-2-x', clubInvite: 'tok en' }), '/tournaments?id=home-t-2-x&invite=tok+en');
});

test('a registration change refreshes the spotlight at once', () => {
  const heard = [];
  const target = new EventTarget();
  target.addEventListener(ENTRIES_CHANGED_EVENT, (event) => heard.push(event.type));
  announceEntriesChanged(target);
  assert.deepEqual(heard, [ENTRIES_CHANGED_EVENT]);
  // Both registration paths announce, and the spotlight subscribes.
  const page = fs.readFileSync(path.join(SRC, 'pages/Tournaments.tsx'), 'utf8');
  assert.equal(page.match(/announceEntriesChanged\(\)/g)?.length, 2, 'register and unregister both announce');
  const spotlight = fs.readFileSync(path.join(SRC, 'components/CrownSpotlight.tsx'), 'utf8');
  assert.match(spotlight, /addEventListener\(ENTRIES_CHANGED_EVENT, load\)/);
  assert.match(spotlight, /removeEventListener\(ENTRIES_CHANGED_EVENT, load\)/);
});

test('closing a linked tournament lobby clears it from the address, so the link works again', () => {
  assert.equal(routeWithoutTournament('/tournaments?id=home-t-2-x&invite=tok'), '/tournaments');
  assert.equal(routeWithoutTournament('/tournaments?id=home-t-2-x'), '/tournaments');
  assert.equal(routeWithoutTournament('/tournaments?tab=live&id=x&invite=y'), '/tournaments?tab=live');
  assert.equal(routeWithoutTournament('/tournaments'), '/tournaments');
  const page = fs.readFileSync(path.join(SRC, 'pages/Tournaments.tsx'), 'utf8');
  assert.match(page, /routeWithoutTournament\(route\)/, 'the lobby close handler uses it');
});

test('a tournament invitation can be dismissed without registering', () => {
  const page = fs.readFileSync(path.join(SRC, 'pages/Tournaments.tsx'), 'utf8');
  const offer = page.slice(page.indexOf('className="tourney-invite"'), page.indexOf('</section>', page.indexOf('className="tourney-invite"')));
  assert.match(offer, />Not now</);
  assert.match(page, /const dismissOffer = useCallback\(\(\) => \{\s*unlinkTournament\(offer\?\.id\);\s*setOffer\(null\);/);
});

test('a registration is announced before the optional lobby lookup, and the invitation cannot be dismissed mid-registration', () => {
  const page = fs.readFileSync(path.join(SRC, 'pages/Tournaments.tsx'), 'utf8');
  const announced = page.indexOf('announceEntriesChanged();\n      sound.play(\'coin\');');
  const lookup = page.indexOf('setDetail((await api.tournament(t.id)).tournament)');
  assert.ok(announced > 0 && lookup > announced, 'the announcement precedes the detail lookup');
  assert.match(page, /try \{ setDetail\(\(await api\.tournament\(t\.id\)\)\.tournament\); \}\n\s+catch \{ toast\(\{ kind: 'error', title: 'Tournament', body: 'You are registered\./);
  assert.match(page, /disabled=\{busy === offer\.id\} onClick=\{dismissOffer\}>Not now/);
});

test('only the latest spotlight refresh may update the card', () => {
  const spotlight = fs.readFileSync(path.join(SRC, 'components/CrownSpotlight.tsx'), 'utf8');
  assert.match(spotlight, /const request = \+\+latest;/);
  assert.match(spotlight, /if \(live && request === latest && viewerId === viewer\) setEditions/);
});

test('the phone events header measures from an anchor that follows the spotlight', () => {
  const events = fs.readFileSync(path.join(SRC, 'components/mobile/MobileEvents.tsx'), 'utf8');
  assert.match(events, /new IntersectionObserver\(/, 'layout changes update the header, not only scrolling');
  assert.match(events, /watcher\.observe\(anchor\);/);
  assert.match(events, /new IntersectionObserver\(pin, /, 'layout changes and scrolling share one rule');
  assert.match(events, /root\.style\.setProperty\('--me-p'[^\n]*\n\s+pin\(\);/, 'scroll jumps past the anchor still pin the header');
  assert.match(events, /watcher\.disconnect\(\);/);
  assert.match(events, /<div ref=\{stickyAnchor\} aria-hidden="true" \/>\n\s+<div className=\{'me-sticky'/);
  assert.doesNotMatch(events, /stickyBar/);
});

test('Home reads only the signed-in account\'s last seat', () => {
  const lobby = fs.readFileSync(path.join(SRC, 'pages/Lobby.tsx'), 'utf8');
  assert.match(lobby, /homeSeat<LobbyTable>\(data\.tables, readOwnRecentTable\(user\?\.id\)\) : null\), \[data, user\?\.id\]\)/);
  const forYou = fs.readFileSync(path.join(SRC, 'components/home/ForYouRow.tsx'), 'utf8');
  assert.match(forYou, /const recent = readOwnRecentTable\(user\?\.id\);/);
  assert.doesNotMatch(forYou, /readRecentTable\(\)/);
});

test('Samsung gold on tournament prizes keeps the GTD badge dark and zero prizes grey', () => {
  const ledger = fs.readFileSync(path.join(SRC, 'desktop-tournament-ledger.css'), 'utf8');
  assert.match(ledger, /\.tref-rows \.tref-prize-gtd \{[^}]*-webkit-text-fill-color: currentColor;/);
  assert.match(ledger, /\.tref-prize\.empty \.tref-prize-amount \{[^}]*-webkit-text-fill-color: #77736b !important;/);
});

test('a route names the tournament it links to', () => {
  assert.equal(linkedTournamentId('/tournaments?id=crown-2&invite=abc'), 'crown-2');
  assert.equal(linkedTournamentId('/tournaments?tab=mine'), null);
  assert.equal(linkedTournamentId('/tournaments'), null);
});

test('a linked invitation survives closing the lobby, and dismissing one never clears another link', () => {
  const page = fs.readFileSync(path.join(SRC, 'pages/Tournaments.tsx'), 'utf8');
  assert.match(page, /if \(id && invite\) rememberInvite\(user\?\.id \?\? null, id, invite\);/);
  assert.match(page, /const invite = inviteFor\(t\.id\);[\s\S]*?await api\.registerTourney\(t\.id, invite \? \{ token: invite, holder: user\.id \} : undefined, entry, startStacks, t\.entryTicket\?\.id\);/);
  assert.match(page, /const invite = inviteFor\(t\.id\);/, 'signing in keeps the invitation too');
  assert.doesNotMatch(page, /params\.get\('invite'\)/, 'registration no longer depends on the address');
  assert.match(page, /if \(id && linkedTournamentId\(route\) === id\) navigate\(routeWithoutTournament\(route\)\);/, 'only the closed or dismissed tournament is unlinked');
  assert.match(page, /const closeDetail = useCallback\(\(\) => \{\s*unlinkTournament\(detail\?\.id\);/, 'closing an old lobby keeps a newer link loading');
  assert.match(page, /setOffer\(\(current\) => \(current && current\.id !== id \? null : current\)\);/, 'a new link drops an older invitation');
});

test('the spotlight starts empty for each account', () => {
  const spotlight = fs.readFileSync(path.join(SRC, 'components/CrownSpotlight.tsx'), 'utf8');
  assert.match(spotlight, /useEffect\(\(\) => \{\n\s+\/\/ Registration badges belong to the account that fetched them; start empty for a new one\.\n\s+setEditions\(\[\]\);/);
  assert.match(spotlight, /if \(live && request === latest && viewerId === viewer\) setEditions/, 'answers for another account are ignored');
});

test('the sticky-header smoke cleans up a sandbox that is still starting when it is stopped', () => {
  const smoke = fs.readFileSync(path.join(SRC, '..', 'tools', 'phone-events-sticky-browser-smoke.mjs'), 'utf8');
  const starting = smoke.indexOf('const starting = startSandbox({ signal: stopping.signal });');
  assert.ok(starting > 0, 'startup is kept as a promise and can be stopped');
  assert.ok(starting < smoke.indexOf("process.once(signal"), 'before any signal can arrive');
  assert.match(smoke, /process\.once\(signal, \(\) => \{\s*stopping\.abort\(\);\s*void cleanup\(\)/, 'a signal stops the backend at once, before the slower cleanup');
  assert.match(smoke, /const started = await starting\.catch\(\(\) => null\);\s*await started\?\.close\(\);/, 'cleanup waits for startup, then closes it');
  assert.doesNotMatch(smoke, /await sandbox\?\.close\(\)/, 'cleanup never depends on startup having finished');
});
