import { MAX_TOURNAMENT_LEVEL } from './tournament-blinds.js';

export function reloadRules(input) {
  const number = (key, max, cap = false) => {
    const value = input[key] === undefined ? 0 : input[key];
    if (cap && (value === 'unlimited' || value === -1)) return -1;
    if (!Number.isSafeInteger(value) || value < 0 || value > max)
      throw Object.assign(new Error('Invalid ' + key), {status:400});
    return value;
  };
  const rules = {
    reentry_max: number('reentry_max', 1_000_000, true),
    rebuy_max: number('rebuy_max', 1_000_000, true),
    rebuy_until_level: number('rebuy_until_level', MAX_TOURNAMENT_LEVEL),
    addon_chips: number('addon_chips', 9_000_000_000),
    addon_fee: number('addon_fee', 9_000_000_000),
  };
  if ((!rules.rebuy_until_level && (rules.rebuy_max || rules.addon_chips)) ||
      (rules.addon_fee && !rules.addon_chips) || (rules.addon_chips && rules.rebuy_until_level === MAX_TOURNAMENT_LEVEL))
    throw Object.assign(new Error('Invalid rebuy period or add-on configuration'), {status:400});
  return rules;
}

export function addonBreak(t, now = Date.now()) {
  return !!t?.addon_chips && now < t.addonBreakUntil;
}

export function reloadOffer(t, kind, level, stack, used, inBreak) {
  if (kind === 'rebuy' && level <= t.rebuy_until_level && stack <= t.starting_stack && (t.rebuy_max === -1 || used < t.rebuy_max))
    return {chips:t.starting_stack, price:t.buyin};
  if (kind === 'addon' && inBreak && stack > 0 && t.addon_chips && !used)
    return {chips:t.addon_chips, price:t.addon_fee};
  return null;
}
