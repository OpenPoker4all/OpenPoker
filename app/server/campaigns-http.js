// SPDX-License-Identifier: AGPL-3.0-only
/**
 * GET  /api/campaigns                       what this visitor may see and how far they are
 * POST /api/campaigns/<id>/join             opt in
 * GET  /api/admin/campaigns                 every campaign with its results
 * POST /api/admin/campaigns                 save a draft, or the texts of a running campaign; `{ id, delete }` removes a draft
 * POST /api/admin/campaigns/preview         how many players a draft reaches and the most it can cost
 * POST /api/admin/campaigns/<id>/start|extend|stop|seen
 *
 * Starting promises the whole budget and raising it promises the difference, both within the daily limit
 * of control-issue.js. Once started, only the texts change: players joined under the rules they saw.
 */
import { randomUUID } from 'node:crypto';
import { changedFields } from './admin-history.js';
import { CAMPAIGN_FIELDS, TEXT_FIELDS, parseCampaign, promisedAs, startError, timeOf } from './campaign-rules.js';
import { toStrictInt } from './validate.js';

const JOIN = /^\/api\/campaigns\/([\w-]{1,40})\/join$/;
const ADMIN = '/api/admin/campaigns';
const ACTION = /^\/api\/admin\/campaigns\/([\w-]{1,40})\/(start|extend|stop|seen)$/;
const ID = /^c[0-9a-f]{12}$/;
const MAX_LISTED = 500;
const NOT_READY = 'The history of older hands is still being prepared. Try again in a few minutes.';

const refuse = (status, error, code) => { throw Object.assign(new Error(error), { refusal: { status, body: { error, ...(code ? { code } : {}) } } }); };
const needsHistory = (campaign) => campaign.audience === 'returning' || campaign.audience === 'active';

export function createCampaignRoutes({ db, json, readBody, requireAdmin, requireUser, viewerOf, campaigns, issue, isConfirmed, now = Date.now }) {
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)').run(actor.login, action, JSON.stringify(detail));
  const known = (id) => campaigns.byId(id) ?? refuse(404, 'not found');
  const checked = (body) => { const { value, error } = parseCampaign(body); return value ?? refuse(400, error); };

  function insert(id, value, actor) {
    db.prepare(`INSERT INTO campaigns (id, ${CAMPAIGN_FIELDS.join(', ')}, created_by, created_at) VALUES (?, ${CAMPAIGN_FIELDS.map(() => '?').join(', ')}, ?, ?)`)
      .run(id, ...CAMPAIGN_FIELDS.map((field) => value[field]), actor.login, new Date(now()).toISOString());
  }
  // Field names come from the fixed lists of campaign-rules.js, never from the request.
  const update = (id, value, fields) => db.prepare(`UPDATE campaigns SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`).run(...fields.map((field) => value[field]), id);

  function save(actor, body) {
    const previous = body.id ? campaigns.byId(String(body.id)) : null;
    const isReturning = body.putBack === true && !previous && ID.test(String(body.id)); // A deleted draft comes back under its own ID.
    if (body.id && !previous && !isReturning) refuse(404, 'not found');
    if (previous?.status === 'ended') refuse(409, 'This promotion has ended. Copy it to run it again.');
    const value = checked(previous?.status === 'live' ? { ...previous, ...Object.fromEntries(TEXT_FIELDS.filter((field) => field in body).map((field) => [field, body[field]])) } : body);
    const changes = changedFields(previous, value, CAMPAIGN_FIELDS);
    if (previous && !Object.keys(changes).length) return { ok: true, id: previous.id };
    const id = previous?.id ?? (isReturning ? String(body.id) : `c${randomUUID().replaceAll('-', '').slice(0, 12)}`);
    if (previous) update(id, value, CAMPAIGN_FIELDS);
    else insert(id, value, actor);
    audit(actor, 'save_campaign', { id, title: value.title, created: !previous, changes });
    return { ok: true, id };
  }

  function remove(actor, id) {
    const campaign = known(id);
    if (campaign.status !== 'draft') refuse(409, 'Only a draft can be deleted. What a promotion paid stays on record.');
    db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
    audit(actor, 'delete_campaign', { id, title: campaign.title, deleted: campaign });
    return { ok: true };
  }

  function promise(req, actor, campaign, amount, write) {
    const { refusal } = issue.promise({ actor, amounts: promisedAs(campaign, amount), source: 'campaign', confirmed: isConfirmed(req) }, write);
    if (refusal) refuse(refusal.status, refusal.body.error, refusal.body.code);
  }

  const ACTIONS = {
    start(req, actor, campaign) {
      if (campaign.status !== 'draft') refuse(409, 'This promotion was already started.');
      const problem = startError(campaign, now());
      if (problem) refuse(400, problem);
      if (needsHistory(campaign) && !campaigns.isHistoryReady(campaign)) refuse(503, NOT_READY);
      const startsAt = new Date(Math.max(now(), campaign.starts_at ? Date.parse(campaign.starts_at) : 0)).toISOString();
      promise(req, actor, campaign, campaign.budget, () => {
        db.prepare("UPDATE campaigns SET status = 'live', starts_at = ? WHERE id = ?").run(startsAt, campaign.id);
        audit(actor, 'start_campaign', { id: campaign.id, title: campaign.title, starts_at: startsAt, ends_at: campaign.ends_at, budget: campaign.budget, reward_kind: campaign.reward_kind });
      });
    },
    extend(req, actor, campaign, body) {
      if (campaign.status !== 'live') refuse(409, 'This promotion is not running.');
      const budget = body.budget === undefined || campaign.goal_kind === 'info' ? campaign.budget : toStrictInt(body.budget, { min: campaign.budget, max: 1_000_000_000 });
      if (budget === null) refuse(400, 'The budget can only be raised. Stop the promotion to spend less.');
      let endsAt;
      try { endsAt = timeOf(body.ends_at, 'end') ?? campaign.ends_at; } catch (error) { refuse(400, error.message); }
      if (endsAt < campaign.ends_at) refuse(400, 'The end can only be moved later. Stop the promotion to end it sooner.');
      const next = { ...campaign, budget, ends_at: endsAt };
      const problem = startError(next, now());
      if (problem) refuse(400, problem);
      const changes = changedFields(campaign, next, ['budget', 'ends_at']);
      if (!Object.keys(changes).length) return;
      promise(req, actor, campaign, budget - campaign.budget, () => {
        db.prepare('UPDATE campaigns SET budget = ?, ends_at = ? WHERE id = ?').run(budget, endsAt, campaign.id);
        audit(actor, 'extend_campaign', { id: campaign.id, title: campaign.title, changes });
      });
    },
    stop(_req, actor, campaign) {
      if (campaign.status !== 'live') refuse(409, 'This promotion is not running.');
      campaigns.end(campaign.id, 'stopped', actor.login);
    },
    seen(_req, _actor, campaign) {
      db.prepare("UPDATE campaigns SET seen_at = COALESCE(seen_at, ?) WHERE id = ? AND status = 'ended'").run(new Date(now()).toISOString(), campaign.id);
    },
  };

  function list() {
    const rows = db.prepare(`SELECT * FROM campaigns ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, COALESCE(ended_at, created_at) DESC LIMIT ${MAX_LISTED}`).all();
    return { now: new Date(now()).toISOString(), limits: issue.summary(), campaigns: rows.map((row) => ({ ...row, results: row.status === 'draft' ? null : campaigns.results(row) })) };
  }

  function preview(body) {
    const value = checked(body);
    if (needsHistory(value) && !campaigns.isHistoryReady(value)) refuse(503, NOT_READY);
    const players = campaigns.reach(value);
    const rewards = value.reward ? Math.floor(value.budget / value.reward) : 0;
    return { players, rewards, mostRewards: Math.min(rewards, players * value.per_player), mostCost: Math.min(rewards, players * value.per_player) * value.reward, problem: startError(value, now()) };
  }

  async function handleAdmin(req, res, pathname) {
    const actor = requireAdmin(req, res);
    if (!actor) return;
    if (pathname === ADMIN && req.method === 'GET') return json(res, 200, list());
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    const body = await readBody(req);
    if (pathname === `${ADMIN}/preview`) return json(res, 200, preview(body));
    const [, id, action] = ACTION.exec(pathname) ?? [];
    if (action) ACTIONS[action](req, actor, known(id), body);
    const answer = action ? { ok: true } : body.delete ? remove(actor, String(body.id)) : save(actor, body);
    campaigns.sweep();
    return json(res, 200, answer);
  }

  async function answer(req, res, { pathname }) {
    if (pathname === ADMIN || pathname === `${ADMIN}/preview` || ACTION.test(pathname)) return handleAdmin(req, res, pathname);
    if (pathname === '/api/campaigns') {
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' });
      res.setHeader('cache-control', 'no-store');
      return json(res, 200, { campaigns: campaigns.visibleTo(viewerOf(req)?.id ?? null) });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    const user = requireUser(req, res);
    if (!user) return undefined;
    const { error, prize } = campaigns.join(JOIN.exec(pathname)[1], user.id);
    return error ? json(res, 409, { error }) : json(res, 200, { ok: true, prize });
  }

  return async function handle(req, res, url) {
    if (!url.pathname.startsWith(ADMIN) && url.pathname !== '/api/campaigns' && !JOIN.test(url.pathname)) return false;
    if (url.pathname.startsWith(ADMIN) && url.pathname !== ADMIN && url.pathname !== `${ADMIN}/preview` && !ACTION.test(url.pathname)) return false;
    try { await answer(req, res, url); }
    catch (error) {
      if (!error.refusal) throw error;
      json(res, error.refusal.status, error.refusal.body);
    }
    return true;
  };
}
