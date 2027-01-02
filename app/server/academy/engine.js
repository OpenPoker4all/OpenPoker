// SPDX-License-Identifier: AGPL-3.0-only
import { holdemValue } from '../hand-value.js';
export function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
const names =
  'Viktor Isabella Marco Yuki Alex Sofia Bruno Luna Nico Ada Hana Felix Rosa Theo Maya Milo Jade Otto Cleo Ezra Ines Kai Vera Leo Remy Aria Nora Luca Dax Iris Rafi Mira Hugo Zara Eli Suki Ravi Eve Finn Nyla Luis Mina Omar June Sam Lena Jules Robin Bea Max Anya Amir Zane Elle Ben Talia Drew Tess Rui Ivo Sol Cora Noah Lyra Juno Ash Pia Cole Adaeze Ren Mae Yuri Cam Freya Kit Lila Ian Ana Rory Aki Eden Taj Joy Arlo Maeve Teo Quinn Uma Liv Lucaia Nell Jude Ali Sage Nia Leon Kira Axel Zoe Gus'.split(
    ' ',
  );
export function roster() {
  const rng = random(914);
  return names.map((name, id) => {
    const aggression = rng(),
      looseness = rng(),
      bluff = rng();
    return {
      id,
      name,
      aggression,
      looseness,
      bluff,
      style: (looseness > 0.5 ? 'Loose' : 'Tight') + (aggression > 0.5 ? ' aggressive' : ' passive'),
      memory: {},
      hands: 0,
      events: 0,
      wins: 0,
      top3: 0,
      places: 0,
    };
  });
}
function strength(hole, board) {
  const a = hole[0] % 13,
    b = hole[1] % 13;
  if (!board.length)
    return a === b
      ? a >= 8
        ? 4
        : 3
      : Math.min(
          3,
          Math.floor(
            (a + b + 2 * (Math.abs(a - b) <= 2) + 2 * (((hole[0] / 13) | 0) === ((hole[1] / 13) | 0))) / 7,
          ),
        );
  const category = holdemValue([...hole, ...board], board.length + 2) >>> 20;
  const hits = board.filter((c) => c % 13 === a || c % 13 === b).length;
  if (category >= 4) return 4;
  if (hits || a === b) return Math.min(4, category + 1 + (Math.max(a, b) >= 10 ? 1 : 0));
  return Math.max(a, b) >= 10 ? 1 : 0;
}
function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const deck = Array.from({ length: 52 }, (_, i) => i);
function decide(p, s, board, bb, price, pot, raiseAllowed, rng, count, info) {
  const b = p.bot,
    power = strength(p.hole, board),
    short = p.stack <= 10 * bb;
  const cost = Math.min(price, p.stack),
    odds = cost / (pot + cost);
  const key = [s, power, +short, price ? (odds > 0.28 ? 2 : 1) : 0, count <= 3 ? 1 : 0].join('/');
  const v = power - 2 + (count <= 3 ? 0.35 : -0.25);
  const attack = v + 2 * b.aggression - 1.6 + (power < 2 ? b.bluff : 0) - odds * 3;
  const logits = [
    price ? 0 : -Infinity,
    0.8 * v + 2 * b.looseness + 0.45 - odds * 5,
    raiseAllowed ? attack : -Infinity,
    raiseAllowed ? attack + (short ? 0.2 : -3) + v * 0.45 : -Infinity,
  ];
  if (info) {
    const late = info.position.includes('BTN') || info.position === 'CO';
    const bubble = info.left === 4 && info.rank < 4;
    const pressure = bubble ? 0.65 : info.left <= 3 ? -0.12 : 0;
    const read = info.read;
    const caution = read && read.hands >= 5 ? (read.pfr < 0.15 ? 0.32 : read.pfr > 0.4 ? -0.2 : 0) : 0;
    logits[1] -= pressure + caution;
    logits[2] += (late ? 0.35 : 0) - pressure - caution;
    logits[3] += (late ? 0.2 : 0) - pressure * 1.5 - caution;
    Object.assign(info, {
      late,
      pressure,
      caution,
      power,
      odds,
      short,
      style: b.style,
      seen: b.memory[key]?.n || 0,
      aggression: b.aggression,
      looseness: b.looseness,
      bluff: b.bluff,
      weights: b.memory[key]?.w || [0, 0, 0, 0],
    });
  }
  const w = b.memory[key]?.w;
  const probs = logits.map((x, i) => Math.exp(x + (w?.[i] || 0)));
  const total = probs.reduce((a, x) => a + x);
  let r = rng() * total,
    action = 0;
  for (let i = 0; i < 4; i++) {
    r -= probs[i];
    if (r < 0) {
      action = i;
      break;
    }
  }
  if (info) info.probs = probs.map((x) => x / total);
  p.trace?.push({ key, action, probs: probs.map((x) => x / total) });
  return action;
}
function pay(p, n) {
  const amount = Math.min(n, p.stack);
  p.stack -= amount;
  p.bet += amount;
  p.paid += amount;
  return amount;
}
export function settle(players) {
  // Players are ordered clockwise starting left of the button for odd chips.
  let previous = 0;
  for (const cap of [...new Set(players.map((p) => p.paid))].sort((a, b) => a - b)) {
    const contributors = players.filter((p) => p.paid >= cap);
    const pot = (cap - previous) * contributors.length;
    previous = cap;
    if (!pot) continue;
    if (contributors.length === 1) {
      contributors[0].stack += pot;
      continue;
    }
    const live = contributors.filter((p) => !p.folded);
    if (!live.length) throw Error('Empty side pot');
    const high = Math.max(...live.map((p) => p.score));
    const winners = live.filter((p) => p.score === high);
    winners.forEach(
      (p, i) => (p.stack += Math.floor(pot / winners.length) + (i < pot % winners.length ? 1 : 0)),
    );
  }
}
function* play(players, bb, rng, train, review) {
  const chips = players.reduce((a, p) => a + p.stack, 0);
  if (players.length > 9) throw Error('Table exceeds nine');
  const cards = shuffle(deck.slice(), rng),
    n = players.length;
  const board = cards.slice(20, 25);
  for (const p of players) {
    p.start = p.stack;
    p.bet = p.paid = 0;
    p.folded = false;
    p.hole = cards.slice(p.seat * 2, p.seat * 2 + 2);
    if (review) {
      p.vpip = p.raised = false;
      p.stats ??= { hands: 0, vpip: 0, pfr: 0 };
    }
    if (train) p.bot.hands++;
  }
  let pot = pay(players[n === 2 ? 1 : 0], bb / 2) + pay(players[n === 2 ? 0 : 1], bb);
  let aggressor = null;
  const position = (p) => {
    const i = players.indexOf(p);
    if (n === 2) return i ? 'BTN/SB' : 'BB';
    return i === 0
      ? 'SB'
      : i === 1
        ? 'BB'
        : i === n - 1
          ? 'BTN'
          : i === n - 2
            ? 'CO'
            : i === 2
              ? 'UTG'
              : 'UTG+' + (i - 2);
  };
  const seats = () =>
    players.map((x) => ({
      name: x.bot.name,
      position: position(x),
      stack: x.stack,
      bet: x.bet,
      folded: x.folded,
    }));
  let live = n;
  for (let s = 0; s < 4 && live > 1; s++) {
    const visible = board.slice(0, [0, 3, 4, 5][s]);
    aggressor = null;
    if (review) review.board = visible;
    let high = s ? 0 : bb,
      min = bb;
    for (const p of players) {
      if (s) p.bet = 0;
      p.last = null;
    }
    let cursor = s ? 0 : n === 2 ? 1 : 2;
    for (;;) {
      const active = players.filter((p) => !p.folded && p.stack);
      if (live === 1 || !active.length) break;
      if (active.length === 1)
        high = Math.min(
          high,
          Math.max(...players.filter((p) => p !== active[0] && !p.folded).map((p) => p.bet)),
        );
      let p;
      for (let k = 0; k < n; k++) {
        const a = players[cursor++ % n];
        if (!a.folded && a.stack && (a.bet < high || (a.last === null && active.length > 1))) {
          p = a;
          break;
        }
      }
      if (!p) break;
      const price = high - p.bet;
      const can = active.length > 1 && p.stack > price && (p.last === null || high - p.last >= min);
      const info = review
        ? {
            name: p.bot.name,
            position: position(p),
            left: n,
            stack: p.stack,
            street: s,
            board: visible,
            bb,
            pot,
            rank: 1 + players.filter((x) => x.start > p.start).length,
            hole: p.hole,
            price: Math.min(price, p.stack),
            bet: p.bet,
            read: aggressor
              ? {
                  name: aggressor.bot.name,
                  hands: aggressor.stats.hands,
                  pfr: aggressor.stats.pfr / (aggressor.stats.hands || 1),
                  vpip: aggressor.stats.vpip / (aggressor.stats.hands || 1),
                }
              : null,
          }
        : null;
      let action,
        extra = 0;
      if (review && p.bot.human) {
        const max = p.bet + p.stack,
          minimum = Math.min(max, high + min);
        const choice = yield {
          number: review.number,
          board: visible,
          hole: p.hole,
          seats: seats(),
          bb,
          pot,
          price: info.price,
          position: position(p),
          rank: info.rank,
          can,
          minimum,
          max,
          actions: review.actions.map((x) => x.public),
        };
        action = choice.action;
        if (action === 2) extra = choice.to - high;
      } else {
        action = decide(p, s, visible, bb, price, pot, can, rng, n, info);
        extra =
          action === 3
            ? p.stack
            : action === 2
              ? Math.max(min, Math.round((pot + price) * (0.4 + rng() * 0.7)))
              : 0;
      }
      if (review) {
        const amount = action === 0 ? 0 : Math.min(p.stack, price + extra);
        const label =
          action === 0
            ? 'fold'
            : action === 1
              ? price
                ? 'call ' + amount
                : 'check'
              : (high ? 'raise' : 'bet') + ' to ' + (amount + p.bet);
        info.action = action;
        info.label = label + (amount === p.stack ? ' (all-in)' : '');
        info.public = { street: s, name: p.bot.name, label: info.label };
        review.actions.push(info);
        if (s === 0 && amount) {
          p.vpip = true;
          if (action >= 2) p.raised = true;
        }
        if (action >= 2) aggressor = p;
      }
      if (action === 0) {
        p.folded = true;
        live--;
        continue;
      }
      pot += pay(p, price + extra);
      if (p.bet > high) {
        min = Math.max(min, p.bet - high);
        high = p.bet;
      }
      p.last = high;
    }
  }
  for (const p of players) if (!p.folded) p.score = holdemValue([...p.hole, ...board], 7);
  settle(players);
  if (review) {
    review.results = players.map((p) => ({
      name: p.bot.name,
      hole: p.hole,
      position: position(p),
      net: p.stack - p.start,
      stack: p.stack,
    }));
    for (const p of players) {
      p.stats.hands++;
      p.stats.vpip += +p.vpip;
      p.stats.pfr += +p.raised;
    }
  }
  if (players.reduce((a, p) => a + p.stack, 0) !== chips) throw Error('Chip imbalance');
}
function finish(p, place) {
  const b = p.bot;
  b.events++;
  b.places += place;
  if (place === 1) b.wins++;
  if (place <= 3) b.top3++;
  const reward = (50.5 - place) / 49.5;
  for (const { key, action, probs } of p.trace) {
    const row = (b.memory[key] ??= { n: 0, mean: 0, w: [0, 0, 0, 0] });
    const diff = reward - row.mean;
    row.mean += diff / ++row.n;
    const step = (0.065 * diff) / Math.sqrt(1 + row.n / 100);
    for (let i = 0; i < 4; i++)
      row.w[i] = Math.max(-2.5, Math.min(2.5, row.w[i] + step * ((i === action ? 1 : 0) - probs[i])));
  }
}
function balance(players, rng) {
  const pool = shuffle(players.slice(), rng),
    tables = [];
  for (let n = Math.ceil(pool.length / 9); n > 0; n--) {
    const seats = pool.splice(0, Math.ceil(pool.length / n));
    seats.forEach((p, i) => (p.seat = i));
    tables.push({ seats, previousBB: -1 });
  }
  return tables;
}
export function tournament(bots, seed, train = false, observe) {
  return run(bots, seed, train, observe).next().value;
}
export function* run(bots, seed, train = false, observe, reviews) {
  const size = bots.length;
  if ((size !== 100 && size !== 9) || new Set(bots).size !== size || (train && size !== 100))
    throw Error('Invalid field');
  const entries = bots.map((bot, id) => ({ bot, id, stack: 1500, trace: train ? [] : null }));
  const places = [],
    rng = random(seed);
  let tables = balance(entries, rng),
    remaining = size,
    h = 0;
  while (remaining > 1) {
    const bb = Math.min(160000, 20 * 2 ** Math.floor(h / 8));
    const out = [];
    observe?.(tables.map((t) => t.seats.length));
    for (const [index, t] of tables.entries()) {
      const players = t.seats,
        n = players.length;
      let next = players.findIndex((p) => p.seat > t.previousBB);
      if (next < 0) next = 0;
      t.previousBB = players[next].seat;
      const first = (next + (n === 2 ? 0 : n - 1)) % n;
      const order = players.slice(first).concat(players.slice(0, first));
      const review = reviews ? { number: h + 1, bb, actions: [] } : null;
      yield* play(order, bb, random(seed + Math.imul(16 * h + index + 1, 0x9e3779b9)), train, review);
      if (reviews) reviews.push(review);
      out.push(...players.filter((p) => !p.stack));
      t.seats = players.filter((p) => p.stack);
    }
    // Hand-for-hand. Break equal starting-stack ties with a seeded draw.
    shuffle(out, rng).sort((a, b) => a.start - b.start);
    for (const p of out) places[p.id] = remaining--;
    const counts = tables.map((t) => t.seats.length);
    if (tables.length > Math.ceil(remaining / 9) || Math.max(...counts) - Math.min(...counts) > 1)
      tables = balance(
        tables.flatMap((t) => t.seats),
        rng,
      );
    if (++h > 500) throw Error('Tournament stalled');
  }
  places[tables[0].seats[0].id] = 1;
  if (train) entries.forEach((p) => finish(p, places[p.id]));
  return places;
}
export function round(bots, rng = Math.random) {
  return tournament(bots, Math.floor(rng() * 2 ** 32), true);
}
