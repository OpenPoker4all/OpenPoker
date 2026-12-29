// Input rules shared by the Creator forms. Browsers compile `pattern` with the `v` flag,
// where a literal hyphen inside a character class must be escaped.

/** Mirrors the server rule /^[a-z][a-z0-9-]{2,60}$/ in contributor-submissions.js. */
export const PLUGIN_ID_PATTERN = '[a-z][a-z0-9\\-]{2,60}';

/** Admin activation requires a UUID merchant ID (admin-creators.js), so ask for one up front. */
export const MERCHANT_ID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}';

/** Reviewed open-source plugins are free in Play Money; only paid use goes through a quote. */
export function freeToTryListing(product: { pricing: string; delivery?: string }): boolean {
  return product.pricing === 'quote' && product.delivery === 'open_source_extension';
}
