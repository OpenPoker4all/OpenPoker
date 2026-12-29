// SPDX-License-Identifier: AGPL-3.0-only
// The one coin NervixPay takes for new payments. Receipts and orders made earlier in another coin
// keep the asset they were created with; only new checkouts and new links use this one.
export const CHECKOUT_NETWORK = 'polygon';
export const CHECKOUT_TOKEN = 'USDC';
export const CHECKOUT_ASSET = `${CHECKOUT_NETWORK}:${CHECKOUT_TOKEN}`;

// Links made before the change can also list these. NervixPay no longer offers them at checkout.
const KNOWN_ASSETS = new Set([CHECKOUT_ASSET, 'bnb:USDC', 'bnb:USDT']);
const assetOf = price => `${price?.network}:${price?.currencyToken}`;

export const checkoutPrices = amount => [{ network: CHECKOUT_NETWORK, currencyToken: CHECKOUT_TOKEN, amount, pricingMode: 'fixed' }];

/** Every price on the link is a known stablecoin at exactly this amount. */
export function pricesMatch(prices, cents) {
  return Array.isArray(prices) && prices.length > 0
    && prices.every(price => KNOWN_ASSETS.has(assetOf(price)) && price.pricingMode === 'fixed' && Number(price.amount) === cents / 100);
}

/** The link charges exactly this amount and can be paid in the coin NervixPay takes today. */
export const canCheckOut = (prices, cents) => pricesMatch(prices, cents) && prices.some(price => assetOf(price) === CHECKOUT_ASSET);
