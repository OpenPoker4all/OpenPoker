import test from 'node:test';
import assert from 'node:assert/strict';
import {flipFlightClosesAt,flipGoStartsAt} from './flip-flight-clock.js';

test('PLAYGG Romanian Flip A–H cutoffs and Go time span one hour from flight A', () => {
  const event={start_at:'2026-11-30T02:05:00+02:00'};
  const hhmm=ms=>new Date(ms).toISOString().slice(11,16);
  assert.deepEqual(Array.from({length:8},(_,i)=>hhmm(flipFlightClosesAt(event,i+1))), ['00:05','00:15','00:25','00:35','00:40','00:45','00:50','01:00']);
  assert.equal(hhmm(flipGoStartsAt(event)),'01:05');
});
