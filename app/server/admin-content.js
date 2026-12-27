// SPDX-License-Identifier: AGPL-3.0-only
/** Checks for what an administrator types into missions and promotion banners, before anything is stored. */
import { toStrictInt } from './validate.js';

export const MISSION_REWARD_KINDS = Object.freeze(['USD', 'PLAY', 'TICKET', 'GEM']);
export const BANNER_SLOTS = Object.freeze(['home', 'tournaments', 'slots', 'casino', 'cashier']);
const MAX_GOAL = 1_000_000;
const MAX_REWARD = 1_000_000_000;
const MAX_SORT = 100_000;
const CONTROL = /[\u0000-\u001f]/;
const SITE_PATH = /^\/(?![/\\])[^\s\\]*$/; // A page or file of this site, never another site or a script.

const text = (value, max) => {
  const clean = String(value ?? '').trim();
  return clean.length <= max && !CONTROL.test(clean) ? clean : null;
};
const sortOf = (value) => toStrictInt(value ?? 0, { min: -MAX_SORT, max: MAX_SORT });

/** `{ value }` ready to store, or `{ error }`. */
export function parseMission(body) {
  const title = text(body.title || 'Mission', 80);
  const description = text(body.description, 300);
  const goal = toStrictInt(body.goal ?? 1, { min: 1, max: MAX_GOAL });
  const reward = toStrictInt(body.reward ?? 100, { min: 1, max: MAX_REWARD });
  const kind = body.reward_kind || 'USD';
  const sort = sortOf(body.sort);
  if (title === null) return { error: 'The title must be at most 80 characters' };
  if (description === null) return { error: 'The description must be at most 300 characters' };
  if (goal === null) return { error: `The goal must be a whole number from 1 to ${MAX_GOAL}` };
  if (reward === null) return { error: `The reward must be a whole number from 1 to ${MAX_REWARD}` };
  if (!MISSION_REWARD_KINDS.includes(kind)) return { error: `The reward kind must be ${MISSION_REWARD_KINDS.join(', ')}` };
  if (sort === null) return { error: 'The order must be a whole number' };
  return { value: { title, description, goal, reward, reward_kind: kind, active: body.active === false ? 0 : 1, sort } };
}

/** `{ value }` ready to store, or `{ error }`. */
export function parseBanner(body) {
  const slot = body.slot || 'home';
  const title = text(body.title, 80);
  const subtitle = text(body.subtitle, 160);
  const image = text(body.image, 300);
  const link = text(body.link, 300);
  const sort = sortOf(body.sort);
  if (!BANNER_SLOTS.includes(slot)) return { error: `The slot must be ${BANNER_SLOTS.join(', ')}` };
  if (title === null || subtitle === null) return { error: 'The title must be at most 80 characters and the subtitle at most 160' };
  for (const [name, value] of [['image', image], ['link', link]]) {
    if (value === null || (value && !SITE_PATH.test(value))) return { error: `The ${name} must be a path on this site, such as /promotions` };
  }
  if (sort === null) return { error: 'The order must be a whole number' };
  return { value: { slot, title, subtitle, image, link, enabled: body.enabled === false ? 0 : 1, sort } };
}
