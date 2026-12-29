// SPDX-License-Identifier: AGPL-3.0-only
/** What a promotion campaign may be: the checks on what an administrator types, before anything is stored. */
import { toStrictInt } from './validate.js';

export const AUDIENCES = Object.freeze(['everyone', 'new', 'returning', 'active', 'players']);
/** What a player does for one reward. `info` only shows a card: it has no reward and no budget. */
export const GOALS = Object.freeze(['join', 'hands', 'wins', 'tournaments', 'info']);
export const REWARD_KINDS = Object.freeze(['PLAY', 'TICKET', 'GEM']);
export const TEXT_FIELDS = Object.freeze(['title', 'subtitle', 'details', 'image', 'link', 'sort']);
export const CAMPAIGN_FIELDS = Object.freeze([...TEXT_FIELDS, 'audience', 'audience_days', 'audience_players', 'opt_in',
  'goal_kind', 'goal', 'reward', 'reward_kind', 'per_player', 'budget', 'starts_at', 'ends_at']);
export const MAX_LISTED_PLAYERS = 500;
export const MAX_RUN_DAYS = 366;
export const DAY_MS = 86_400_000;
const CENTS_PER_CHIP = 100;
const MAX_REWARD = 10_000_000, MAX_BUDGET = 1_000_000_000, MAX_GOAL = 100_000, MAX_PER_PLAYER = 1000, MAX_DAYS = 365, MAX_SORT = 100_000;
const WITH_DAYS = new Set(['new', 'returning', 'active']);
const CONTROL = /[\u0000-\u001f]/;
const CONTROL_EXCEPT_LINES = /[\u0000-\u0009\u000b-\u001f]/;
const SITE_PATH = /^\/(?![/\\])[^\s\\]*$/; // A page or file of this site, never another site or a script.

const refuse = (error) => { throw Object.assign(new Error(error), { isInput: true }); };
const line = (value, max, error, pattern = CONTROL) => {
  const clean = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  return clean.length <= max && !pattern.test(clean) ? clean : refuse(error);
};
const sitePath = (value, name) => {
  const path = line(value, 300, `The ${name} must be a path on this site, such as /promotions`);
  return !path || SITE_PATH.test(path) ? path : refuse(`The ${name} must be a path on this site, such as /promotions`);
};
const whole = (value, min, max, name) => toStrictInt(value, { min, max }) ?? refuse(`${name} must be a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}`);
const oneOf = (value, list, name) => (list.includes(value) ? value : refuse(`${name} must be ${list.join(', ')}`));
/** ISO UTC text, or null when left open. */
export const timeOf = (value, name) => {
  if (value === null || value === undefined || value === '') return null;
  const time = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? refuse(`The ${name} is not a valid time`) : new Date(time).toISOString();
};

function listedPlayers(value) {
  const ids = [...new Set(String(value ?? '').split(/[\s,;]+/).filter(Boolean).map((id) => id.replace(/^#/, '')))];
  if (!ids.length) refuse('List the IDs of the players this is for');
  if (ids.length > MAX_LISTED_PLAYERS) refuse(`List at most ${MAX_LISTED_PLAYERS} players`);
  if (!ids.every((id) => /^[1-9]\d{0,14}$/.test(id))) refuse('Players are listed by their number, such as 12, 57');
  return ids.map(Number).sort((a, b) => a - b).join(',');
}

/** Audiences that depend on which hands someone played. */
export const needsHistory = ({ audience }) => audience === 'returning' || audience === 'active';

/** Who something is for. Throws what refuse() throws, so the caller answers with its text. */
export function parseAudience(body) {
  const audience = oneOf(body.audience ?? 'everyone', AUDIENCES, 'The audience');
  return {
    audience, audience_days: WITH_DAYS.has(audience) ? whole(body.audience_days, 1, MAX_DAYS, 'The number of days') : 0,
    audience_players: audience === 'players' ? listedPlayers(body.audience_players) : '',
  };
}

function parseReward(body, goalKind) {
  if (goalKind === 'info') return { goal: 1, reward: 0, reward_kind: 'PLAY', per_player: 0, budget: 0, opt_in: 0 };
  const reward = whole(body.reward, 1, MAX_REWARD, 'The reward');
  const budget = whole(body.budget, 1, MAX_BUDGET, 'The budget');
  if (budget < reward) refuse('The budget must pay for at least one reward');
  return {
    goal: goalKind === 'join' ? 1 : whole(body.goal, 1, MAX_GOAL, 'The goal'),
    reward, reward_kind: oneOf(body.reward_kind ?? 'PLAY', REWARD_KINDS, 'The reward kind'),
    per_player: goalKind === 'join' ? 1 : whole(body.per_player ?? 1, 1, MAX_PER_PLAYER, 'Rewards per player'),
    budget, opt_in: goalKind === 'join' || Boolean(body.opt_in) ? 1 : 0, // Joining is what a "join" campaign pays for.
  };
}

/** `{ value }` ready to store as a draft, or `{ error }`. Whether it may start is decided by startError. */
export function parseCampaign(body) {
  try {
    const title = line(body.title, 80, 'The title must be at most 80 characters') || refuse('Give the promotion a title');
    const audience = parseAudience(body);
    const goalKind = oneOf(body.goal_kind ?? 'hands', GOALS, 'The goal');
    const startsAt = timeOf(body.starts_at, 'start'), endsAt = timeOf(body.ends_at, 'end');
    if (startsAt && endsAt && startsAt >= endsAt) refuse('The end must be after the start');
    return { value: {
      title, subtitle: line(body.subtitle, 160, 'The short text must be at most 160 characters'),
      details: line(body.details, 2000, 'The details must be at most 2,000 characters', CONTROL_EXCEPT_LINES),
      image: sitePath(body.image, 'image'), link: sitePath(body.link, 'link'), sort: whole(body.sort ?? 0, -MAX_SORT, MAX_SORT, 'The order'),
      ...audience, goal_kind: goalKind, ...parseReward(body, goalKind), starts_at: startsAt, ends_at: endsAt,
    } };
  } catch (error) {
    if (!error.isInput) throw error;
    return { error: error.message };
  }
}

/** Why a draft cannot start at `now`, or null. */
export function startError(campaign, now) {
  const start = Math.max(now, campaign.starts_at ? Date.parse(campaign.starts_at) : now);
  if (!campaign.ends_at) return 'Choose when it ends';
  if (Date.parse(campaign.ends_at) <= start) return 'The end must be in the future and after the start';
  if (Date.parse(campaign.ends_at) - now > MAX_RUN_DAYS * DAY_MS) return `It must end within ${MAX_RUN_DAYS} days`;
  return null;
}

/** An amount of rewards as control-issue.js counts it: chips in hundredths, tickets and gems one by one. */
export const promisedAs = (campaign, amount) => [campaign.reward_kind === 'PLAY'
  ? { currency: 'USD', amount: amount * CENTS_PER_CHIP } : { currency: campaign.reward_kind, amount }];
