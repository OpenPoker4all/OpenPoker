import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatSatelliteTicket, prizeText } from '../src/lib/tournamentPrizes.ts';
import { BUYIN_OPTIONS, inCategory } from '../src/lib/tournamentFilters.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('formatSatelliteTicket hides raw target_stack protocol and currency dollar signs', () => {
  assert.equal(
    formatSatelliteTicket('target_stack:1800', 'Deepstack Championship · NLH · Play Money'),
    'Deepstack Championship · NLH · Play Money ticket',
  );
  assert.equal(formatSatelliteTicket('target_stack:1800'), 'Target Stack (1,800) ticket');
  assert.equal(formatSatelliteTicket('Sunday Major $250K'), 'Sunday Major 250K ticket');
  assert.equal(formatSatelliteTicket('Quick Flip'), 'Speed Flip ticket');
  assert.equal(formatSatelliteTicket(''), 'Seat ticket');
  assert.equal(prizeText({ place: 1, amount: 0, ticket: 'target_stack:1800' }, (n) => String(n)), 'Target Stack (1,800) ticket');
  assert.equal(prizeText({ place: 1, amount: 0, ticket: 'Sunday Major' }, (n) => String(n)), 'Sunday Major ticket');
});

test('Play Money filter buy-in labels never display dollar signs', () => {
  for (const option of BUYIN_OPTIONS) {
    assert.equal(option.label.includes('$'), false, `unexpected $ in ${option.label}`);
  }
});

test('Shootout & N-Stack excludes Deepstack events and Freeroll excludes Day 2 qualifier finals', () => {
  assert.equal(inCategory({ id: 'a', name: 'Deepstack Satellite · Target Stack · Play Money', status: 'registering', start_at: '', buyin: 100, fee: 0, mode: 'SATELLITE' }, 'shootout'), false);
  assert.equal(inCategory({ id: 'b', name: 'Deepstack Championship · NLH · Play Money', status: 'registering', start_at: '', buyin: 200, fee: 0, mode: 'STANDARD' }, 'shootout'), false);
  assert.equal(inCategory({ id: 'c', name: '6-Max Shootout Championship', status: 'registering', start_at: '', buyin: 1000, fee: 80, mode: 'SHOOTOUT' }, 'shootout'), true);
  assert.equal(inCategory({ id: 'd', name: "3-Stack Hold'em · N-Stack Championship", status: 'registering', start_at: '', buyin: 1500, fee: 120, n_stacks: 3 }, 'shootout'), true);
  assert.equal(inCategory({ id: 'e', name: 'The Weekender · Day 2 Final Phase', status: 'registering', start_at: '', buyin: 0, fee: 0, phase_type: 'final' }, 'ggmasters'), false);
  assert.equal(inCategory({ id: 'f', name: 'Daily Freeroll 2,000', status: 'registering', start_at: '', buyin: 0, fee: 0 }, 'ggmasters'), true);
});

test('mobile CSS and tournament UI surfaces guard horizontal scroll, z-index, satellite links, and DOM caps', () => {
  const phoneCss = read('src/phone-shell.css');
  assert.match(phoneCss, /\.me\s+\.series-bar\s*\{[^}]*overflow-x:\s*auto/);
  assert.doesNotMatch(phoneCss, /\.me\s+\.series-bar\s*\{[^}]*overflow:\s*visible/);
  const filterCss = read('src/mobile-filter-sheet.css');
  assert.match(filterCss, /\.mfs\s*\{[^}]*z-index:\s*440/);
  const lobbyCss = read('src/tournament-lobby.css');
  assert.match(lobbyCss, /\.tl-title p\s*\{[^}]*white-space:\s*normal/);
  const panels = read('src/components/tournaments/TournamentLobbyPanels.tsx');
  assert.match(panels, /formatSatelliteTicket\(t\.ticket,\s*target\?\.name\)/);
  assert.match(panels, /Open target: \{playName\(target\.name\)\}/);
  assert.match(read('src/components/tournaments/FlipEntryDialog.tsx'), /playName\(event\.name\)/);
  assert.match(read('src/components/tournaments/StackChoiceDialog.tsx'), /playName\(event\.name\)/);
  assert.match(read('src/components/mobile/MobileEvents.tsx'), /COMPLETED_INITIAL/);
  // The freeroll banner opens an event a player can still enter or watch, never a cancelled one.
  assert.match(read('src/components/mobile/MobileEvents.tsx'), /const isFreeOpen = \(t: any\) => \(t\.status === 'registering' \|\| t\.status === 'running'\) &&/);
});
