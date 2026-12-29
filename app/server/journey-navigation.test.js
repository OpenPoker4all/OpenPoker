// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prizeShown } from '../src/lib/mobileLobby.ts';
const read = file => readFileSync(new URL('../src/'+file,import.meta.url),'utf8');

test('Short Deck shows the placement pool separately from bounties before and after the detail fetch', async () => {
  const event={ruleset:'play_short_deck_pko',entrants:12,buyin:100,bounty:50};
  assert.deepEqual(prizeShown(event),{kind:'money',amount:600});
  const { bountyFund }=await import('../src/lib/tournamentPrizes.ts');
  assert.equal(bountyFund(event),600);
  assert.equal(bountyFund({...event,status:'cancelled'}),0);
  assert.equal(bountyFund({...event,ruleset:'play_flip_go'}),0);
  assert.equal(prizeShown({...event,prizePool:720}).amount,720);
});
test('browsing keeps the mounted seat and disables background action keys',()=>{
  const table=read('pages/TablePage.tsx');
  assert.match(table,/Stop watching/);
  assert.match(table,/if \(minimized\) return;/);
  assert.match(read('App.tsx'),/Return to table/);
});
test('owner coverage and directory attribution are explicit',()=>{
  assert.match(read('pages/Lobby.tsx'),/hostBillingAccount\?\.owner_waiver/);
  assert.match(read('components/CreatorStudioOverview.tsx'),/Published submissions/);
  assert.match(read('pages/Creators.tsx'),/built-in games/);
});
test('optional verified membership is offered alongside free requests only when eligible',()=>{
  assert.match(read('pages/ClubCasinoSite.tsx'),/verifiedMembershipAvailable/);
  assert.match(read('pages/Organizers.tsx'),/Optional verified membership · 1 USDT/);
});
test('owner onboarding shows coverage even when there is no expiry or available balance',()=>{
  const steps=read('components/OrganizerStartChecklist.tsx');
  assert.match(steps,/account\.owner_waiver \|\| freeWeek/);
  assert.match(steps,/Organizer membership is covered by owner access/);
  assert.match(steps,/Owner access covers setup and active hours/);
  assert.match(read('components/CreatorStudioOverview.tsx'),/Owner access covers Creator membership/);
});
test('a return shortcut cannot unmount another foreground table',()=>{
  assert.ok(read('App.tsx').includes('!current && !!background.length && <div className="seat-shortcuts">'));
  assert.ok(read('pages/TablePage.tsx').includes("observing || route.startsWith('/table/')"));
});
