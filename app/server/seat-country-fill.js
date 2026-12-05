const COUNTRY = /^[A-Za-z]{2}$/;
const CACHE_LIMIT = 5000;

/**
 * Fills a seated player's country from the account when seating left it out (tournament
 * seating copies only id, nick and avatar). Each account is looked up once; misses are cached too.
 */
export function createSeatCountryFiller(lookup) {
  const cache = new Map();
  const countryOf = (id) => {
    if (!cache.has(id)) {
      if (cache.size >= CACHE_LIMIT) cache.clear();
      const value = String(lookup(id) || '');
      cache.set(id, COUNTRY.test(value) ? value.toUpperCase() : '');
    }
    return cache.get(id);
  };
  return (seats) => {
    for (const seat of seats) {
      const player = seat?.player;
      if (!player || player.country || player.id == null) continue;
      const country = countryOf(player.id);
      if (country) player.country = country;
    }
  };
}
