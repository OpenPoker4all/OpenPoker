// Small wording and arithmetic helpers that keep money screens honest at the moment of payment.
import { MERCHANT_ID_PATTERN } from './contributorRules.ts';

export type MembershipCharge = { affordable: boolean; afterCents: number; shortCents: number };

/** What a membership charge leaves on the service credit balance, or how much is missing. */
export function membershipCharge(priceCents: number, balanceCents: number): MembershipCharge {
  const affordable = balanceCents >= priceCents;
  return affordable
    ? { affordable, afterCents: balanceCents - priceCents, shortCents: 0 }
    : { affordable, afterCents: balanceCents, shortCents: priceCents - balanceCents };
}

export const SERVICE_CREDITS_DEFINITION = 'Service credits are your platform balance in US dollars (1 credit = $1). They pay for memberships and game hosting fees. They are not Cash Chips or Play Money chips.';

export const membershipButtonLabel = (active: boolean, price: string) => `${active ? 'Renew' : 'Activate'} · ${price} for one month`;

export const pluginToggleLabel = (enabled: boolean) => (enabled ? 'Enabled for this club' : 'Off for this club');

export const MERCHANT_ID_HINT = 'This is not a valid merchant ID. It is a UUID of 36 characters, such as 123e4567-e89b-42d3-a456-426614174000.';

// The whole value must match, as the field's `pattern` requires. No flag: the pattern is plain ASCII,
// and the `v` flag is a syntax error in Safari 16 and Chrome 111, where it would stop the app loading.
const MERCHANT_ID = new RegExp(`^(?:${MERCHANT_ID_PATTERN})$`);

/** The inline message for a merchant ID being typed: empty while the field is empty or valid. */
export const merchantIdHint = (value: string) => (value && !MERCHANT_ID.test(value) ? MERCHANT_ID_HINT : '');
