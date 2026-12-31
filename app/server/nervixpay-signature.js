// SPDX-License-Identifier: AGPL-3.0-only
// Checks the signature on a notice from NervixPay: `t=<seconds>,v1=<hex>,v2=<hex>`. v1 signs `<t>.<raw body>`;
// v2 also signs the event and delivery headers: `<t>.<event>.<delivery>.<raw body>`.
import { verifyMarketplaceWebhook } from './marketplace-commerce.js';

/** The parts of the header by name, or null when it is malformed or names one twice. */
function signatureParts(header) {
  if (typeof header !== 'string' || header.length > 1000) return null;
  const parts = new Map();
  for (const item of header.split(',')) {
    const [, name, value] = item.trim().match(/^([a-z][a-z0-9]*)=([^=\s]+)$/i) || [];
    if (!name || parts.has(name.toLowerCase())) return null;
    parts.set(name.toLowerCase(), value);
  }
  return parts;
}

/**
 * True when the notice is recent and every signature version known here is correct. One of them is enough, so
 * older notices with v1 alone still pass. A version added later is ignored: NervixPay keeps sending the ones above.
 */
export function verifyNervixPaySignature({ rawBody, header, event = '', delivery = '', secret, now = Date.now() }) {
  const parts = signatureParts(header);
  if (!parts || (!parts.has('v1') && !parts.has('v2'))) return false;
  const signed = (version, body) => !parts.has(version)
    || verifyMarketplaceWebhook({ rawBody: body, timestamp: parts.get('t'), signature: parts.get(version), secret, now });
  return signed('v1', rawBody) && (!parts.has('v2') || (!!event && !!delivery && signed('v2', `${event}.${delivery}.${rawBody}`)));
}
