// SPDX-License-Identifier: AGPL-3.0-only
// A fixed piece of single-thread work like the server's own (JSON of a full table), so runs on
// different machines can be compared. Run it directly to measure the machine you deploy to.
import { pathToFileURL } from 'node:url';

const WARM_UP_MS = 300, MEASURE_MS = 1000;
const SAMPLE = {
  seats: Array.from({ length: 9 }, (_, i) => ({ id: i, nick: `p${i}`, stack: 1000 * i, cards: ['As', 'Kd'], bet: i, avatar: 'a'.repeat(40) })),
  board: ['2c', '3d', '4h'],
  log: Array.from({ length: 30 }, (_, i) => `line ${i}`),
};

function roundTrips(ms) {
  const end = performance.now() + ms;
  let count = 0;
  while (performance.now() < end) { JSON.parse(JSON.stringify(SAMPLE)); count++; }
  return Math.round(count / ms * 1000);
}

export function singleThreadSpeed() {
  roundTrips(WARM_UP_MS);
  return roundTrips(MEASURE_MS);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) console.log(singleThreadSpeed());
