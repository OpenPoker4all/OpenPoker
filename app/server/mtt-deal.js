// Generalized MTT final-table ICM deal / chop state machine (Gap G20).
//
// Rules (GGPoker Tournament Policy):
// - Not allowed in Spin & Gold, Mystery Battle Royale, Satellites, or Flipouts.
// - All remaining finalists must opt in ("Request deal").
// - Once unanimous opt-in is reached, play pauses and Malmuth–Harville ICM splits
//   are computed from the live stacks and remaining unpaid prizes.
// - Every finalist must accept the proposed splits; any single decline resumes play
//   immediately. Once everyone accepts, the deal locks in ("dealMade = true") and
//   play continues for final rank/trophy while payouts follow the agreed ICM amounts.

import { computeMttIcmSplits, isDealAllowedForTournament } from './gg-tournament-rules.js';

export const MAX_DEAL_PLAYERS = 9;
/** How long a proposal waits for every finalist's answer. Dealing is paused meanwhile. (OpenPlayers rule.) */
export const DEAL_VOTE_MS = 120_000;

/**
 * An unanswered proposal lapses: it counts as declined and play resumes. Without a limit one
 * finalist who never answers (asleep, disconnected) held the final table for good.
 */
export function expireMttDeal(deal, now = Date.now()) {
  if (!deal || deal.phase !== 'proposing' || !Number.isFinite(deal.voteEndsAt) || now < deal.voteEndsAt) return { changed: false, deal };
  return { changed: true, deal: { ...deal, optIns: [], phase: 'idle', splits: null, accepts: [], voteEndsAt: null } };
}

/** True when the proposal on the table was worked out for exactly the players still in. */
function proposalCoversField(deal, alivePlayers) {
  const aliveIds = new Set(alivePlayers.map((p) => p.id));
  return Array.isArray(deal.splits) && deal.splits.length === aliveIds.size && deal.splits.every((s) => aliveIds.has(s.id));
}

/**
 * A proposal is a split among named players. Once one of them is out (left the table, removed),
 * the shares no longer add up for the players remaining: accepting it paid the survivors less
 * than the pool and left the leaver's share unpaid. The proposal is withdrawn instead, and
 * whoever still wants a deal asks again.
 */
export function voidMttDealOnFieldChange(deal, alivePlayers = []) {
  if (!deal || deal.completed || deal.phase !== 'proposing' || proposalCoversField(deal, alivePlayers)) return { changed: false, deal };
  return { changed: true, deal: { ...deal, optIns: [], phase: 'idle', splits: null, accepts: [], voteEndsAt: null } };
}

export function createMttDeal(tournament) {
  return {
    allowed: isDealAllowedForTournament(tournament),
    optIns: [],       // player IDs who opted in
    phase: 'idle',    // 'idle' | 'proposing' | 'accepted'
    splits: null,     // [{ id, nick, stack, amount }]
    accepts: [],      // player IDs who accepted the current proposal
    completed: null,  // { awards: [{ id, nick, stack, amount }], acceptedAt }
  };
}

export function mttDealSnapshot(deal, alivePlayers = []) {
  if (!deal || !deal.allowed) return null;
  const aliveIds = alivePlayers.map((p) => p.id);
  const optIns = (deal.optIns || []).filter((id) => aliveIds.includes(id));
  const accepts = (deal.accepts || []).filter((id) => aliveIds.includes(id));
  return {
    allowed: true,
    eligible: alivePlayers.length >= 2 && alivePlayers.length <= MAX_DEAL_PLAYERS && !deal.completed,
    phase: deal.completed ? 'accepted' : deal.phase,
    optIns,
    accepts,
    needed: alivePlayers.length,
    splits: deal.completed ? deal.completed.awards : deal.splits,
    dealMade: !!deal.completed,
    acceptedAt: deal.completed?.acceptedAt || null,
    // When an open proposal lapses, so the table can show how long there is to answer.
    voteEndsAt: !deal.completed && deal.phase === 'proposing' && Number.isFinite(deal.voteEndsAt) ? deal.voteEndsAt : null,
  };
}

/**
 * Toggle a finalist's deal opt-in. When all alive finalists have opted in:
 * - If `deferProposal` is true (a live hand or bust settlement is in flight),
 *   transitions to 'pending' so the room pauses the next deal and calculates
 *   ICM splits strictly against settled stacks once the hand finishes.
 * - Otherwise transitions directly to 'proposing' with Malmuth–Harville ICM splits.
 */
export function toggleMttDealOptIn(deal, { playerId, optIn = true, alivePlayers = [], remainingPrizes = [], deferProposal = false }) {
  if (!deal || !deal.allowed) return { ok: false, error: 'Deals are not allowed in this tournament' };
  if (deal.completed) return { ok: false, error: 'A deal has already been agreed' };
  if (alivePlayers.length < 2 || alivePlayers.length > MAX_DEAL_PLAYERS) {
    return { ok: false, error: `Deals are available with 2 to ${MAX_DEAL_PLAYERS} players remaining` };
  }
  const aliveIds = new Set(alivePlayers.map((p) => p.id));
  if (!aliveIds.has(playerId)) return { ok: false, error: 'Only active finalists may request a deal' };

  const nextOptIns = new Set((deal.optIns || []).filter((id) => aliveIds.has(id)));
  if (optIn) nextOptIns.add(playerId);
  else nextOptIns.delete(playerId);

  if (nextOptIns.size === alivePlayers.length) {
    if (deferProposal) {
      return {
        ok: true,
        deal: {
          ...deal,
          optIns: [...nextOptIns],
          phase: 'pending',
          splits: null,
          accepts: [],
        },
      };
    }
    const splits = computeMttIcmSplits(alivePlayers, remainingPrizes);
    return {
      ok: true,
      deal: {
        ...deal,
        optIns: [...nextOptIns],
        phase: 'proposing',
        splits,
        accepts: [],
      },
    };
  }

  return {
    ok: true,
    deal: {
      ...deal,
      optIns: [...nextOptIns],
      phase: 'idle',
      splits: null,
      accepts: [],
    },
  };
}

/**
 * Reconcile a deferred ('pending') deal once all live hands and bust settlements
 * have finished, computing ICM splits strictly against settled stacks.
 */
export function settlePendingMttDeal(deal, { alivePlayers = [], remainingPrizes = [] }) {
  if (!deal || !deal.allowed || deal.completed) return { changed: false, deal };
  if (deal.phase !== 'pending') return { changed: false, deal };
  const aliveIds = new Set(alivePlayers.map((p) => p.id));
  const optIns = (deal.optIns || []).filter((id) => aliveIds.has(id));
  if (alivePlayers.length < 2 || alivePlayers.length > MAX_DEAL_PLAYERS || optIns.length !== alivePlayers.length) {
    return {
      changed: true,
      deal: { ...deal, optIns, phase: 'idle', splits: null, accepts: [] },
    };
  }
  const splits = computeMttIcmSplits(alivePlayers, remainingPrizes);
  return {
    changed: true,
    deal: { ...deal, optIns, phase: 'proposing', splits, accepts: [] },
  };
}

/**
 * Accept or decline an active ICM deal proposal.
 * One decline cancels the proposal and resumes play immediately.
 * Unanimous acceptance locks the awards.
 */
export function respondMttDeal(deal, { playerId, accept, alivePlayers = [], now = Date.now() }) {
  if (!deal || deal.phase !== 'proposing' || !deal.splits) {
    return { ok: false, error: 'No active deal proposal' };
  }
  const aliveIds = new Set(alivePlayers.map((p) => p.id));
  if (!aliveIds.has(playerId)) return { ok: false, error: 'Only active finalists may respond' };
  if (!proposalCoversField(deal, alivePlayers)) return { ok: false, error: 'The players at the table changed. Ask for a new deal.' };

  if (!accept) {
    return {
      ok: true,
      declined: true,
      deal: {
        ...deal,
        optIns: [],
        phase: 'idle',
        splits: null,
        accepts: [],
      },
    };
  }

  const nextAccepts = new Set((deal.accepts || []).filter((id) => aliveIds.has(id)));
  nextAccepts.add(playerId);

  if (nextAccepts.size === alivePlayers.length) {
    return {
      ok: true,
      accepted: true,
      deal: {
        ...deal,
        phase: 'accepted',
        accepts: [...nextAccepts],
        completed: {
          awards: deal.splits.map((s) => ({ ...s })),
          acceptedAt: now,
        },
      },
    };
  }

  return {
    ok: true,
    deal: {
      ...deal,
      accepts: [...nextAccepts],
    },
  };
}

/**
 * The amount an accepted deal awards a player, or undefined when no deal covers them.
 * Every settlement path asks this first, so an agreed award is never replaced by the ladder.
 */
export function mttDealAward(deal, playerId) {
  return deal?.completed?.awards?.find((award) => award.id === playerId)?.amount;
}
