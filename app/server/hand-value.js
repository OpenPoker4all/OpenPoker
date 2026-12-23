// Fast hand values for simulations. A hand becomes one number that orders hands exactly as
// compareScores orders score5's arrays: six hex digits, the category and then up to five ranks.
// Pots are still paid from score5; hand-value.test.js holds the two to the same ranking.
const RANK_COUNT = 13;
const RANK_MASK = (1 << RANK_COUNT) - 1;
const LOWEST_RANK = 2;
const ACE_BIT = 1 << 12;
const STANDARD_WHEEL = ACE_BIT | 0b1111; // A-2-3-4-5
const SHORT_WHEEL = ACE_BIT | 0b11110000; // A-6-7-8-9
const SUIT_INDEX = Object.freeze({ s: 0, h: 1, d: 2, c: 3 });

const STANDARD = Object.freeze({ fullHouse: 6, flush: 5, straight: 4, trips: 3 });
const SHORT_DECK = Object.freeze({ flush: 6, fullHouse: 5, trips: 4, straight: 3 });

const highest = (mask) => 31 - Math.clz32(mask);

function straightHigh(mask, wheel, wheelHigh) {
  for (let low = RANK_COUNT - 5; low >= 0; low--) if (((mask >> low) & 0b11111) === 0b11111) return low + 4 + LOWEST_RANK;
  return (mask & wheel) === wheel ? wheelHigh : 0;
}

function topFive(mask) {
  let packed = 0;
  for (let place = 16, left = mask; place >= 0 && left; place -= 4) {
    const bit = highest(left);
    packed |= (bit + LOWEST_RANK) << place;
    left &= ~(1 << bit);
  }
  return packed;
}

// Indexed by a 13-bit set of ranks (bit 0 is the two, bit 12 the ace).
const RANK_SETS = Array.from({ length: 1 << RANK_COUNT }, (_, mask) => mask);
const TOP_FIVE = Int32Array.from(RANK_SETS, topFive);
const HAS_FIVE = Uint8Array.from(RANK_SETS, (mask) => (TOP_FIVE[mask] & 0xf ? 1 : 0));
const STRAIGHT = Uint8Array.from(RANK_SETS, (mask) => straightHigh(mask, STANDARD_WHEEL, 5));
const SHORT_STRAIGHT = Uint8Array.from(RANK_SETS, (mask) => straightHigh(mask, SHORT_WHEEL, 9));

// A card is a bit in one of two words: spades and hearts in the first, diamonds and clubs in the second.
const SPLIT = 2 * RANK_COUNT;
const MAJOR = Int32Array.from({ length: 52 }, (_, id) => (id < SPLIT ? 1 << id : 0));
const MINOR = Int32Array.from({ length: 52 }, (_, id) => (id < SPLIT ? 0 : 1 << (id - SPLIT)));

/** A card's number, 0 to 51. */
export const cardId = (card) => SUIT_INDEX[card.s] * RANK_COUNT + card.v - LOWEST_RANK;

function valueOf(major, minor, shortDeck) {
  const s = major & RANK_MASK, h = major >> RANK_COUNT, d = minor & RANK_MASK, c = minor >> RANK_COUNT;
  const any = s | h | d | c;
  const straights = shortDeck ? SHORT_STRAIGHT : STRAIGHT;
  const category = shortDeck ? SHORT_DECK : STANDARD;
  const suited = HAS_FIVE[s] ? s : HAS_FIVE[h] ? h : HAS_FIVE[d] ? d : HAS_FIVE[c] ? c : 0;
  if (suited && straights[suited]) return (8 << 20) | (straights[suited] << 16);

  const atLeastTwo = (s & h) | (d & c) | ((s | h) & (d | c));
  const atLeastThree = (s & h & (d | c)) | (d & c & (s | h));
  const quads = s & h & d & c;
  if (quads) return (7 << 20) | (TOP_FIVE[quads] & 0xf0000) | ((TOP_FIVE[any & ~quads] & 0xf0000) >> 4);

  if (shortDeck && suited) return (category.flush << 20) | TOP_FIVE[suited];
  const trips = atLeastThree ? 1 << highest(atLeastThree) : 0;
  const pairs = atLeastTwo & ~trips;
  if (trips && pairs) return (category.fullHouse << 20) | (TOP_FIVE[trips] & 0xf0000) | ((TOP_FIVE[pairs] & 0xf0000) >> 4);
  if (suited) return (category.flush << 20) | TOP_FIVE[suited];

  const straight = straights[any];
  if (straight && !(shortDeck && trips)) return (category.straight << 20) | (straight << 16);
  if (trips) return (category.trips << 20) | TOP_FIVE[trips] | ((TOP_FIVE[any & ~trips] & 0xff000) >> 4);
  if (!pairs) return TOP_FIVE[any];

  const first = 1 << highest(pairs);
  const others = pairs & ~first;
  if (!others) return (1 << 20) | TOP_FIVE[first] | ((TOP_FIVE[any & ~first] & 0xfff00) >> 4);
  const second = 1 << highest(others);
  return (2 << 20) | TOP_FIVE[first | second] | ((TOP_FIVE[any & ~(first | second)] & 0xf0000) >> 8);
}

/** The value of the best five among the first `count` cards. */
export function holdemValue(cards, count, shortDeck = false) {
  if (count < 5) throw new RangeError('Not enough cards to evaluate this hand');
  let major = 0, minor = 0;
  for (let i = 0; i < count; i++) {
    major |= MAJOR[cards[i]];
    minor |= MINOR[cards[i]];
  }
  return valueOf(major, minor, shortDeck);
}

/** The value of the best hand made of exactly two hole cards and three of the board's cards. */
export function omahaValue(hole, holeCount, board, boardCount = board.length) {
  if (holeCount < 2 || boardCount < 3) throw new RangeError('Not enough cards to evaluate this hand');
  let best = 0;
  for (let a = 0; a < boardCount - 2; a++) for (let b = a + 1; b < boardCount - 1; b++) for (let c = b + 1; c < boardCount; c++) {
    const major = MAJOR[board[a]] | MAJOR[board[b]] | MAJOR[board[c]];
    const minor = MINOR[board[a]] | MINOR[board[b]] | MINOR[board[c]];
    for (let x = 0; x < holeCount - 1; x++) for (let y = x + 1; y < holeCount; y++) {
      const value = valueOf(major | MAJOR[hole[x]] | MAJOR[hole[y]], minor | MINOR[hole[x]] | MINOR[hole[y]], false);
      if (value > best) best = value;
    }
  }
  return best;
}
