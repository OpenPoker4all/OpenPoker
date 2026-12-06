// SPDX-License-Identifier: AGPL-3.0-only
/** The startup card (Dan's OpenPoker announcement) that follows the logo when the app opens. */

/** Brand slots an admin may upload: `intro` is the startup card for phones, `introWide` the one for tablets and desktops. */
export const BRAND_SLOTS = Object.freeze(['logo', 'promo', 'intro', 'introWide']);
export const STARTUP_CARD_SECONDS_SETTING = 'startup_card_seconds';
export const STARTUP_CARD_SECONDS = Object.freeze({ min: 3, max: 15, fallback: 5 });

export function isValidStartupCardSeconds(value) {
  return Number.isInteger(value) && value >= STARTUP_CARD_SECONDS.min && value <= STARTUP_CARD_SECONDS.max;
}

/** How long the card stays up; a missing or broken setting reads as the 5 s default. */
export function startupCardSeconds(getSetting) {
  const value = getSetting(STARTUP_CARD_SECONDS_SETTING, STARTUP_CARD_SECONDS.fallback);
  return isValidStartupCardSeconds(value) ? value : STARTUP_CARD_SECONDS.fallback;
}
