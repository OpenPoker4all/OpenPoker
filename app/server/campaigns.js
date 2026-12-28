// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Promotion campaigns: who may take part, what they did, what they were paid, and when it stops.
 *
 * A campaign never pays more than its budget: every reward is counted in the campaign's row in the same
 * transaction that pays the player. It stops by itself when the next reward no longer fits or its end has
 * passed. Who belongs to the audience is measured at the start, so it cannot be reached by waiting.
 */
import { DAY_MS } from './campaign-rules.js';
import { handRowBefore, sqlTime } from './hand-rows.js';

/** A player without a hand for this long before the start counts as returned when they play again. */
export const AWAY_DAYS = 14;

export function ensureCampaigns(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, subtitle TEXT NOT NULL, details TEXT NOT NULL, image TEXT NOT NULL, link TEXT NOT NULL, sort INTEGER NOT NULL,
      audience TEXT NOT NULL, audience_days INTEGER NOT NULL, audience_players TEXT NOT NULL, opt_in INTEGER NOT NULL,
      goal_kind TEXT NOT NULL, goal INTEGER NOT NULL, reward INTEGER NOT NULL, reward_kind TEXT NOT NULL, per_player INTEGER NOT NULL,
      budget INTEGER NOT NULL, spent INTEGER NOT NULL DEFAULT 0 CHECK (spent >= 0 AND spent <= budget),
      starts_at TEXT, ends_at TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','ended')),
      ended_at TEXT, ended_reason TEXT, seen_at TEXT, first_row INTEGER, window_row INTEGER, away_row INTEGER,
      created_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns(status);
    CREATE TABLE IF NOT EXISTS campaign_players (
      campaign_id TEXT NOT NULL, user_id INTEGER NOT NULL, joined_at TEXT NOT NULL, was_away INTEGER NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0, hands INTEGER NOT NULL DEFAULT 0, rewards INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (campaign_id, user_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS campaign_events (
      campaign_id TEXT NOT NULL, user_id INTEGER NOT NULL, tournament_id TEXT NOT NULL,
      PRIMARY KEY (campaign_id, user_id, tournament_id)) WITHOUT ROWID;`);
}

/**
 * `pay(userId, amount, memo, kind, reference)` credits a wallet inside the transaction it is called in.
 * `tournamentRun(id)` names one run of a tournament: a daily event keeps its ID.
 */
export function createCampaigns({ db, pay, tournamentRun, notify = () => {}, now = Date.now }) {
  ensureCampaigns(db);
  const byId = db.prepare('SELECT * FROM campaigns WHERE id = ?');
  const liveRows = db.prepare("SELECT * FROM campaigns WHERE status = 'live' ORDER BY sort, ends_at, id");
  const playerRow = db.prepare('SELECT * FROM campaign_players WHERE campaign_id = ? AND user_id = ?');
  const addPlayer = db.prepare('INSERT OR IGNORE INTO campaign_players (campaign_id, user_id, joined_at, was_away) VALUES (?,?,?,?)');
  const addEvent = db.prepare('INSERT OR IGNORE INTO campaign_events (campaign_id, user_id, tournament_id) VALUES (?,?,?)');
  const saveProgress = db.prepare('UPDATE campaign_players SET hands = hands + ?, progress = ? WHERE campaign_id = ? AND user_id = ?');
  const savePaid = db.prepare('UPDATE campaign_players SET rewards = rewards + 1, paid = paid + ?, progress = 0 WHERE campaign_id = ? AND user_id = ?');
  const audit = db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)');
  const GUEST = `guest_${'[0-9a-f]'.repeat(8)}-${'[0-9a-f]'.repeat(3)}`;
  // Rewards are for players: not for bots (their password is no salted hash), not for guests (anyone can make many), nor for those who can start a campaign or help run one.
  const PERSON = `u.deleted_at IS NULL AND u.banned = 0 AND u.is_admin = 0 AND u.staff_role IS NULL AND instr(u.password, ':') > 0 AND u.login NOT GLOB '${GUEST}'`;
  const isPerson = db.prepare(`SELECT 1 FROM users u WHERE u.id = ? AND ${PERSON}`);
  const PLAYED = 'EXISTS (SELECT 1 FROM hand_players p WHERE p.user_id = u.id AND p.hand_row > $from AND p.hand_row <= $to)';
  const AUDIENCE = {
    everyone: '1', new: 'u.created_at >= $since', active: PLAYED, returning: `u.created_at < $since AND NOT ${PLAYED}`,
    players: "u.id IN (SELECT value FROM json_each('[' || $list || ']'))",
  };
  const isMember = Object.fromEntries(Object.entries(AUDIENCE).map(([name, sql]) => [name, db.prepare(`SELECT 1 FROM users u WHERE u.id = $id AND ${PERSON} AND ${sql}`)]));
  const members = Object.fromEntries(Object.entries(AUDIENCE).map(([name, sql]) => [name, db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE ${PERSON} AND ${sql}`)]));
  const nextMembers = Object.fromEntries(Object.entries(AUDIENCE).map(([name, sql]) => [name, db.prepare(`SELECT u.id FROM users u WHERE u.id > $id AND ${PERSON} AND ${sql} ORDER BY u.id LIMIT $limit`)]));
  const wasAway = db.prepare(`SELECT 1 FROM users u WHERE u.id = $id AND u.created_at < $since AND NOT ${PLAYED}`);

  let open = []; // Campaigns running now, so a finished hand costs nothing when there are none.
  let nextStart = Infinity; // When the next scheduled campaign is due to open.
  let outside = new Set(); // Who was found not to belong to an automatic campaign.

  const inTransaction = (work) => {
    if (db.isTransaction) return work();
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
  };

  const rowBefore = (time) => handRowBefore(db, time);
  const startOf = (campaign) => Math.max(0, campaign.starts_at ? Date.parse(campaign.starts_at) : now());
  const awayDays = (campaign) => (campaign.audience === 'returning' ? campaign.audience_days : AWAY_DAYS);
  function placesAt(campaign, start) {
    return { first_row: rowBefore(start), window_row: rowBefore(start - campaign.audience_days * DAY_MS), away_row: rowBefore(start - awayDays(campaign) * DAY_MS) };
  }
  /** Only the values the audience's own query names: SQLite refuses the others. */
  function valuesFor(campaign, start, extra = {}) {
    const since = sqlTime(start - campaign.audience_days * DAY_MS), played = { $from: campaign.window_row, $to: campaign.first_row };
    const own = { everyone: {}, new: { $since: since }, active: played, returning: { $since: since, ...played }, players: { $list: campaign.audience_players } };
    return { ...extra, ...own[campaign.audience] };
  }
  const isEligible = (campaign, userId) => Boolean(isMember[campaign.audience].get(valuesFor(campaign, startOf(campaign), { $id: userId })));

  /** How many accounts a draft would reach if it started now. */
  function reach(campaign) {
    const start = now();
    return Number(members[campaign.audience].get(valuesFor({ ...campaign, ...placesAt(campaign, start) }, start)).n);
  }
  /** The audience fixed at one moment, for something sent to it in steps: later sign-ups and hands change nothing. */
  const fix = (campaign, start = now()) => ({ ...campaign, starts_at: new Date(start).toISOString(), ...placesAt(campaign, start) });
  /** The next accounts of a fixed audience, by ID. */
  const membersAfter = (campaign, id, limit) => nextMembers[campaign.audience].all(valuesFor(campaign, startOf(campaign), { $id: id, $limit: limit })).map((row) => Number(row.id));
  /** Older hands are indexed step by step after an update; until then "has not played" cannot be known. */
  function isHistoryReady(campaign) {
    const waiting = Number(db.prepare('SELECT next_row FROM hand_players_progress WHERE id = 1').get()?.next_row ?? 0);
    return waiting <= Math.min(...Object.values(placesAt(campaign, now())));
  }

  function results(campaign) {
    const row = db.prepare(`SELECT COUNT(*) AS joined, COALESCE(SUM(hands > 0), 0) AS played, COALESCE(SUM(rewards > 0), 0) AS rewarded, COALESCE(SUM(rewards), 0) AS rewards,
      COALESCE(SUM(was_away = 1 AND hands > 0), 0) AS returned FROM campaign_players WHERE campaign_id = ?`).get(campaign.id);
    return { ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)])), cost: campaign.spent, left: campaign.budget - campaign.spent };
  }

  function refresh() {
    const live = liveRows.all();
    open = live.filter((campaign) => campaign.first_row !== null);
    nextStart = Math.min(...live.filter((campaign) => campaign.first_row === null).map(startOf));
    outside = new Set();
  }

  /** Stop for good. `actor` is an administrator, or "system" when it stopped by itself. */
  function end(id, reason, actor = 'system') {
    return inTransaction(() => {
      const at = new Date(now()).toISOString();
      const isChanged = db.prepare("UPDATE campaigns SET status = 'ended', ended_at = ?, ended_reason = ?, seen_at = ? WHERE id = ? AND status = 'live'")
        .run(at, reason, actor === 'system' ? null : at, id).changes > 0;
      if (!isChanged) return null;
      open = open.filter((campaign) => campaign.id !== id);
      const campaign = byId.get(id);
      audit.run(actor, 'end_campaign', JSON.stringify({ id, title: campaign.title, reason, ...results(campaign) }));
      return campaign;
    });
  }

  /** Open what has started, end what is over. */
  function sweep() {
    const at = new Date(now()).toISOString();
    for (const campaign of liveRows.all()) {
      if (campaign.ends_at <= at) end(campaign.id, 'date');
      else if (campaign.first_row === null && campaign.starts_at <= at) {
        const places = placesAt(campaign, Date.parse(campaign.starts_at));
        db.prepare('UPDATE campaigns SET first_row = ?, window_row = ?, away_row = ? WHERE id = ?').run(places.first_row, places.window_row, places.away_row, campaign.id);
      }
    }
    refresh();
  }

  const isOpen = (campaign) => { const at = new Date(now()).toISOString(); return campaign.starts_at <= at && at < campaign.ends_at; };
  const canPay = (campaign) => campaign.spent + campaign.reward <= campaign.budget;

  /** Pays one reward. Null when the budget is used up. The caller then calls endIfSpent(). */
  function reward(id, userId) {
    const campaign = byId.get(id);
    if (campaign.status !== 'live' || !canPay(campaign) || !isPerson.get(userId)) return null; // Banned or made staff since they joined.
    const number = Number(playerRow.get(id, userId).rewards) + 1;
    if (number > campaign.per_player) return null;
    db.prepare('UPDATE campaigns SET spent = spent + reward WHERE id = ?').run(id);
    savePaid.run(campaign.reward, id, userId);
    pay(userId, campaign.reward, `Promotion: ${campaign.title}`, campaign.reward_kind, `campaign:${id}:${number}`);
    return { type: 'campaign_reward', campaignId: id, title: campaign.title, amount: campaign.reward, kind: campaign.reward_kind };
  }

  /** Called once everyone in a hand is counted, so the history says what the report says. */
  const endIfSpent = (id) => { if (!canPay(byId.get(id))) end(id, 'budget'); };

  function enter(campaign, userId) {
    const since = sqlTime(startOf(campaign) - awayDays(campaign) * DAY_MS);
    const away = wasAway.get({ $id: userId, $since: since, $from: campaign.away_row, $to: campaign.first_row });
    addPlayer.run(campaign.id, userId, new Date(now()).toISOString(), away ? 1 : 0);
    return playerRow.get(campaign.id, userId);
  }

  /** Opting in. `{ error }` tells the player why not; joining twice changes nothing. */
  function join(id, userId) {
    const prize = inTransaction(() => {
      const campaign = byId.get(id);
      if (!campaign || campaign.status !== 'live' || campaign.first_row === null || !isOpen(campaign) || !campaign.opt_in) return { error: 'This promotion is not running.' };
      if (playerRow.get(id, userId)) return { prize: null };
      if (!isEligible(campaign, userId)) return { error: 'This promotion is not open to your account.' };
      enter(campaign, userId);
      const prize = campaign.goal_kind === 'join' ? reward(id, userId) : null;
      if (prize) endIfSpent(id);
      return { prize };
    });
    if (prize.prize) notify(userId, prize.prize);
    return prize;
  }

  function countHand(campaign, userId, { winnerIds, tournamentId }) {
    const key = `${campaign.id}\n${userId}`;
    let player = playerRow.get(campaign.id, userId);
    if (!player) {
      if (campaign.opt_in || outside.has(key)) return null;
      if (!isEligible(campaign, userId)) { outside.add(key); return null; }
      player = enter(campaign, userId);
    }
    const isDone = campaign.goal_kind === 'join' || player.rewards >= campaign.per_player;
    const step = isDone ? 0
      : campaign.goal_kind === 'hands' ? 1
        : campaign.goal_kind === 'wins' ? Number(winnerIds.includes(userId))
          : Number(Boolean(tournamentId) && addEvent.run(campaign.id, userId, tournamentRun(tournamentId)).changes > 0);
    const progress = player.progress + step;
    saveProgress.run(1, progress, campaign.id, userId);
    return step && progress >= campaign.goal ? reward(campaign.id, userId) : null;
  }

  /** Counts one finished hand for the people who were dealt in. */
  function onHand({ playerIds, winnerIds = [], tournamentId = null }) {
    if (now() >= nextStart) sweep(); // One that was due since the last sweep counts this hand too.
    const running = open.filter((campaign) => campaign.goal_kind !== 'info' && isOpen(campaign));
    if (!running.length || !playerIds.length) return;
    const prizes = inTransaction(() => running.flatMap((campaign) => {
      const won = playerIds.flatMap((userId) => {
        const prize = countHand(campaign, userId, { winnerIds, tournamentId });
        return prize ? [{ userId, prize }] : [];
      });
      if (won.length) endIfSpent(campaign.id);
      return won;
    }));
    for (const { userId, prize } of prizes) notify(userId, prize);
  }

  /** What a visitor or player may see now. Nothing here tells who else is invited. */
  function visibleTo(userId) {
    return open.filter(isOpen).flatMap((stale) => {
      const campaign = byId.get(stale.id);
      const mine = userId ? playerRow.get(campaign.id, userId) : null;
      if (campaign.status !== 'live') return [];
      if (!mine && (userId ? !isEligible(campaign, userId) : !['everyone', 'new'].includes(campaign.audience))) return [];
      const { id, title, subtitle, details, image, link, opt_in: optIn, goal_kind: goalKind, goal, reward: amount, reward_kind: rewardKind, per_player: perPlayer, ends_at: endsAt } = campaign;
      return [{ id, title, subtitle, details, image, link, optIn: Boolean(optIn), goalKind, goal, reward: amount, rewardKind, perPlayer, endsAt,
        rewardsLeft: amount ? Math.floor((campaign.budget - campaign.spent) / amount) : null,
        mine: mine && { progress: mine.progress, rewards: mine.rewards, paid: mine.paid } }];
    });
  }

  sweep();
  return { byId: (id) => byId.get(id) ?? null, end, sweep, refresh, join, onHand, visibleTo, results, reach, isHistoryReady, fix, membersAfter };
}
