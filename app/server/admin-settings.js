// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Game settings and the jackpot adjustment.
 *
 *   GET  /api/admin/settings            the editable settings only
 *   POST /api/admin/settings            { name: value, … }: just the ones to change
 *   POST /api/admin/jackpot             { amount, reason, reference? }: add to or take from the jackpot
 *
 * The settings table also holds values the server itself changes during play (jackpot, mint totals,
 * schedules). A form that sent those back would undo everything since it was opened, so only the
 * names below are accepted. A refused save changes nothing.
 */
import { validateCashDropSettings } from './rush-pool.js';
import { RETENTION_SETTING, isValidRetention } from './admin-snapshots.js';
import { STARTUP_CARD_SECONDS_SETTING, isValidStartupCardSeconds } from './startup-card.js';
import { signUpPromise } from './control-promises.js';
import { cleanGrantReason, GRANT_REASON, toInt } from './validate.js';

const SETTINGS_ROUTE = '/api/admin/settings';
const JACKPOT_ROUTE = '/api/admin/jackpot';
const GAMINGO_DEMO = /^gamingo_platform_demo_[1-9][0-9]*$/;
const MAX_MONEY = 1e12;
const REFERENCE = /^[0-9a-f-]{36}$/;

const isWhole = (min, max) => (value) => Number.isSafeInteger(value) && value >= min && value <= max;
const isFlag = (value) => typeof value === 'boolean';
const whole = (min, max) => ({ valid: isWhole(min, max), rule: `must be a whole number from ${min} to ${max}` });
const flag = { valid: isFlag, rule: 'must be true or false' };
const cashDrop = { valid: () => true, rule: '' }; // Checked together by validateCashDropSettings.

const RULES = new Map(Object.entries({
  site_name: {
    valid: (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 60 && !/[\u0000-\u001f]/.test(value),
    rule: 'must be 1 to 60 characters',
  },
  rake_percent: whole(0, 10),
  rake_cap: whole(1, 1e9),
  bot_speed_ms: whole(100, 10_000),
  default_balance: whole(0, MAX_MONEY),
  welcome_bonus: whole(0, MAX_MONEY),
  deposit_max: whole(1, MAX_MONEY),
  deposit_daily_max: whole(1, MAX_MONEY),
  maintenance: flag,
  showcase_tournaments: flag,
  [RETENTION_SETTING]: { valid: isValidRetention, rule: 'must be a whole number from 1 to 50' },
  [STARTUP_CARD_SECONDS_SETTING]: { valid: isValidStartupCardSeconds, rule: 'must be a whole number of seconds from 3 to 15' },
  rush_cashdrop_rate: cashDrop,
  rush_cashdrop_amount_bb: cashDrop,
}));

const ruleFor = (key) => RULES.get(key) ?? (GAMINGO_DEMO.test(key) ? flag : null);
export const isEditableSetting = (key) => ruleFor(key) !== null;

/** Every reason this change cannot be saved; empty when it can. */
export function settingsErrors(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return ['Settings must be an object'];
  const errors = Object.entries(body).flatMap(([key, value]) => {
    const rule = ruleFor(key);
    if (!rule) return [`${key} cannot be changed here`];
    return rule.valid(value) ? [] : [`${key} ${rule.rule}`];
  });
  return [...errors, ...validateCashDropSettings(body)];
}

/**
 * @param {{ db: any, json: Function, requireAdmin: Function, readBody: Function, getSetting: Function, setSetting: Function,
 *   defaults: () => Record<string, unknown>, jackpotSeed: number, onSaved: (keys: string[]) => void }} deps
 *   `defaults` gives the effective value of settings that were never stored.
 */
export function createAdminSettingsRoute({ db, json, requireAdmin, readBody, getSetting, setSetting, defaults, jackpotSeed, onSaved, issue, isConfirmed }) {
  const audit = db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)');
  const inTransaction = (work) => {
    if (db.isTransaction) return work(); // Part of an undo, which commits or fails as one.
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };

  function readSettings() {
    const stored = db.prepare('SELECT key FROM settings').all().map((row) => row.key).filter(isEditableSetting);
    return { ...defaults(), ...Object.fromEntries(stored.map((key) => [key, getSetting(key)])) };
  }

  /** Null when saved, else why it was refused. */
  function saveSettings(actor, body, confirmed) {
    const current = readSettings();
    const changed = Object.entries(body).filter(([key, value]) => current[key] !== value);
    if (!changed.length) return null;
    const { refusal } = issue.promise({ actor, amounts: signUpPromise(db, current, { ...current, ...body }), source: 'sign-up money', confirmed }, () => {
      for (const [key, value] of changed) setSetting(key, value);
      const detail = Object.fromEntries(changed.map(([key, value]) => [key, { from: current[key] ?? null, to: value }]));
      audit.run(actor.login, 'settings', JSON.stringify(detail));
    });
    if (refusal) return refusal;
    onSaved(changed.map(([key]) => key));
    return null;
  }

  function adjustJackpot(req, actor, body) {
    const amount = toInt(body?.amount, { min: -MAX_MONEY, max: MAX_MONEY });
    if (!amount) return { status: 400, body: { error: 'Enter a whole, non-zero amount' } };
    const reason = cleanGrantReason(body.reason);
    if (!reason) return { status: 400, body: { error: `Give a reason of ${GRANT_REASON.min}-${GRANT_REASON.max} characters` } };
    const reference = body.reference ?? null;
    if (reference !== null && !REFERENCE.test(reference)) return { status: 400, body: { error: 'Invalid reference' } };
    return inTransaction(() => {
      // A retry whose first answer was lost must not add the amount twice.
      const earlier = reference && db.prepare("SELECT detail FROM audit_log WHERE action = 'jackpot_adjust' AND substr(detail, -36) = ?").get(reference);
      if (earlier && !earlier.detail.startsWith(`${amount}: `)) return { status: 409, body: { error: 'This change was already made with a different amount' } };
      if (earlier) return { status: 200, body: { ok: true, jackpot: Number(getSetting('jackpot', jackpotSeed)) || 0, replayed: true } };
      const before = Number(getSetting('jackpot', jackpotSeed)) || 0;
      const jackpot = before + amount;
      if (jackpot < 0) return { status: 400, body: { error: 'The jackpot cannot go below zero' } };
      const amounts = [{ currency: 'USD', amount }];
      const refusal = issue.check(actor, amounts, { confirmed: isConfirmed(req) });
      if (refusal) return refusal;
      setSetting('jackpot', jackpot);
      issue.record(actor, amounts, 'jackpot');
      audit.run(actor.login, 'jackpot_adjust', `${amount}: ${reason} (${before} to ${jackpot})${reference ? ` ${reference}` : ''}`);
      return { status: 200, body: { ok: true, jackpot } };
    });
  }

  /** Returns false when the request is not for one of these routes. */
  async function handle(req, res, url) {
    if (url.pathname !== SETTINGS_ROUTE && url.pathname !== JACKPOT_ROUTE) return false;
    const actor = requireAdmin(req, res);
    if (!actor) return true;
    if (url.pathname === JACKPOT_ROUTE) {
      if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return true; }
      const result = adjustJackpot(req, actor, await readBody(req));
      json(res, result.status, result.body);
      return true;
    }
    if (req.method === 'GET') { json(res, 200, { settings: readSettings() }); return true; }
    if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return true; }
    const body = await readBody(req);
    const errors = settingsErrors(body);
    if (errors.length) { json(res, 400, { error: errors.join('; '), errors }); return true; }
    const refusal = saveSettings(actor, body, isConfirmed(req));
    if (refusal) { json(res, refusal.status, refusal.body); return true; }
    json(res, 200, { ok: true });
    return true;
  }
  /** What an undo needs, with the same checks and history as a save from the form. */
  handle.store = {
    read: readSettings, save: saveSettings, errors: settingsErrors,
    jackpot: () => Number(getSetting('jackpot', jackpotSeed)) || 0, setJackpot: (value) => setSetting('jackpot', value),
  };
  return handle;
}
