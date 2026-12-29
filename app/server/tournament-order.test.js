import test from 'node:test';
import assert from 'node:assert/strict';
import * as filters from '../src/lib/tournamentFilters.ts';

const event=(id,status,start_at)=>({id,status,start_at,name:id,buyin:100,fee:0});
const NOW=Date.parse('2026-11-30T17:00:00Z');
test('running events stay above upcoming events and old completed fixtures without changing input',()=>{
 const events=[event('old','completed','2026-11-29T10:00:00Z'),event('later','registering','2026-11-30T18:00:00Z'),event('live','running','2026-11-30T16:30:00Z'),event('soon','registering','2026-11-30T17:00:00Z'),event('recent','completed','2026-11-30T16:00:00Z')];
 const before=events.slice();
 assert.deepEqual(filters.orderTournamentLobby(events,NOW).map(t=>t.id),['live','soon','later','recent','old']);
 assert.deepEqual(events,before);
});
test('invalid start dates sort last within their status group',()=>{
 const events=[event('unknown','registering','invalid'),event('soon','registering','2026-11-30T17:00:00Z'),event('bad-history','completed','invalid'),event('recent','completed','2026-11-30T16:00:00Z')];
 assert.deepEqual(filters.orderTournamentLobby(events,NOW).map(t=>t.id),['soon','unknown','recent','bad-history']);
});
