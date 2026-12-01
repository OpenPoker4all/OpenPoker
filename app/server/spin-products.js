import { SPIN_SEATS, spinOutcome } from './spin.js';

// Wallet units are hundredths of Play Money; poker chips have their own units.
// These profiles are not seeded or offered while their native stack maps are incomplete.
const PRODUCTS = Object.freeze({
  'native-5000': Object.freeze({ key: 'native-5000', entryRaw: 500000, provisionalChips: 1,
    actionSeconds: 12, startingChipsByMultiplier: Object.freeze({ 2: 300 }) }),
  'native-10000': Object.freeze({ key: 'native-10000', entryRaw: 1000000, provisionalChips: 1,
    actionSeconds: 12, startingChipsByMultiplier: Object.freeze({}) }),
});

export function publicSpinProduct(cfg) {
  if (cfg.game !== 'spingold' || cfg.chip_economy || cfg.spin_product == null) return null;
  const product = Object.hasOwn(PRODUCTS, cfg.spin_product) && PRODUCTS[cfg.spin_product];
  if (!product) throw new RangeError('Unknown public Spin product');
  if (Number(cfg.min_buyin) !== product.entryRaw || Number(cfg.max_buyin) !== product.entryRaw) {
    throw new RangeError('Spin product requires its fixed wallet entry');
  }
  if (Number(cfg.seats) !== SPIN_SEATS) throw new RangeError('Spin product requires three seats');
  return product;
}

export function spinProductOutcome(product, ticket) {
  // Reuse the existing wheel probabilities/shares; only monetary units are scaled.
  const row = spinOutcome(product.entryRaw / 100, ticket);
  const startingChips = product.startingChipsByMultiplier[row.multiplier];
  if (!Number.isSafeInteger(startingChips) || startingChips <= 0) {
    throw new RangeError(`Unobserved starting stack for ${product.key} at ${row.multiplier}x`);
  }
  return { ...row, buyIn: product.entryRaw, prizePool: row.prizePool * 100,
    prizes: row.prizes.map(prize => prize * 100), startingChips };
}
