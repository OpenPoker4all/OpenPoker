// The shuffle test on /openpoker: the server's own steps, run in the visitor's browser, counted live.
export const CARDS = 52;
export const RUN = 100000;
const FRAME_BUDGET_MS = 9;
const BATCH = 50;
const WORDS = 16384; // 64 KiB, the most one getRandomValues call may fill
const CELL = 11;

/** A 0-to-1 source with the same 32 bits of cryptographic randomness as the server's. */
export function browserRng(crypto = globalThis.crypto) {
  const words = new Uint32Array(WORDS);
  let next = WORDS;
  return () => {
    if (next === WORDS) { crypto.getRandomValues(words); next = 0; }
    return words[next++] / 2 ** 32;
  };
}

/** The same steps, in the same order, as shuffle() in app/server/poker.js. It reorders the deck it is given. */
export function shuffle(deck, rng) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Shuffles fresh decks and adds one to counts[card * 52 + place] for every card. */
export function countShuffles(counts, times, rng) {
  const deck = new Uint8Array(CARDS);
  for (let n = 0; n < times; n++) {
    for (let c = 0; c < CARDS; c++) deck[c] = c;
    shuffle(deck, rng);
    for (let place = 0; place < CARDS; place++) counts[deck[place] * CARDS + place]++;
  }
}

/** How far the most uneven card-and-place pair is from an even share, in percent. */
export function furthest(counts, total) {
  const even = total / CARDS;
  return counts.reduce((most, count) => Math.max(most, Math.abs(count - even)), 0) / even * 100;
}

const mix = (a, b, k) => Math.round(a + (b - a) * k);
/** Ink when a pair never happened, gold at an even share, pale above it. */
export function shade(ratio) {
  const up = Math.min(1, ratio), over = Math.min(1, Math.max(0, ratio - 1) / 1.2);
  return `rgb(${mix(mix(22, 231, up), 255, over)} ${mix(mix(18, 182, up), 250, over)} ${mix(mix(20, 75, up), 225, over)})`;
}

function start(root) {
  const canvas = root.querySelector('canvas'), button = root.querySelector('button');
  const total = root.querySelector('#shuffleCount'), result = root.querySelector('#shuffleResult'), said = root.querySelector('#shuffleSaid');
  const pen = canvas.getContext('2d'), rng = browserRng(), counts = new Uint32Array(CARDS * CARDS);
  let done = 0, goal = 0;
  const number = (value) => value.toLocaleString('en-US');
  const draw = () => {
    pen.fillStyle = '#0b0a0c';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    counts.forEach((count, i) => {
      pen.fillStyle = shade(done ? count * CARDS / done : 0);
      pen.fillRect((i % CARDS) * CELL + .5, Math.floor(i / CARDS) * CELL + .5, CELL - 1, CELL - 1);
    });
    total.textContent = number(done);
    if (done) result.textContent = `An even share is ${number(Math.round(done / CARDS))} for every pair. The furthest pair is ${furthest(counts, done).toFixed(1)}% away.`;
  };
  const step = () => {
    const from = performance.now();
    // Start slowly enough to see the noise, then go as fast as the frame allows.
    const most = Math.max(4, Math.ceil(done * .06));
    let ran = 0;
    while (done < goal && ran < most && performance.now() - from < FRAME_BUDGET_MS) {
      const times = Math.min(BATCH, goal - done, most - ran);
      countShuffles(counts, times, rng);
      done += times; ran += times;
    }
    draw();
    if (done < goal) { requestAnimationFrame(step); return; }
    button.disabled = false;
    button.textContent = `Shuffle ${number(RUN)} more`;
    said.textContent = `${number(done)} shuffles done. ${result.textContent}`;
  };
  button.addEventListener('click', () => {
    goal = done + RUN;
    button.disabled = true;
    button.textContent = 'Shuffling…';
    requestAnimationFrame(step);
  });
  draw();
  root.hidden = false;
}

const root = globalThis.document?.querySelector('#shuffleTest');
if (root) start(root);
