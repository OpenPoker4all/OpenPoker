// What a running event still owes the players left when an administrator cancels it.
// The refund rule itself (fee and bounty back, pool split by policy) is computeCancellationRefunds;
// this decides how much of the pool is still unpaid, which depends on any final-table deal.
import { computeCancellationRefunds } from './gg-tournament-rules.js';
import { mttDealAward } from './mtt-deal.js';

const wholeChips = (value) => Math.max(0, Math.floor(Number(value) || 0));

/**
 * @param survivors  players still in, with the stacks to split by
 * @param payouts    the room's current payout ladder
 * @param finished   places already ranked, with what each was paid
 * @param poolFor    (inTheMoney) => the event's whole prize pool; the guarantee top-up counts only in the money
 * @param fee        entry fee returned to each survivor
 * @param tableDeal  a deal made by table vote (TournamentRoom.deal), if any
 * @param mttDeal    a deal made through the tournament controls (TournamentRoom.mttDeal), if any
 */
export function runningCancellationRefunds({ survivors = [], payouts = [], finished = [], poolFor, fee = 0, tableDeal = null, mttDeal = null }) {
  if (!survivors.length) return [];

  // A deal by table vote credits every share the moment it is made. Only its reserve, the part
  // still played for, is unpaid: refunding the pool again paid the finalists twice.
  if (tableDeal?.status === 'made') {
    return computeCancellationRefunds({ phase: 'itm', survivors, collectedPool: wholeChips(tableDeal.reserve), feePerPlayer: fee, nextPrize: 0 });
  }

  // A deal through the tournament controls fixes each finalist's award and pays it when they
  // finish. Cancelling does not reopen that agreement: everyone still in gets their award.
  if (mttDeal?.completed) {
    const feeRefund = wholeChips(fee);
    return survivors.map((player) => {
      const poolShare = wholeChips(mttDealAward(mttDeal, player.id));
      const bountyRefund = wholeChips(player.bounty);
      return { id: player.id, nick: player.nick || '', feeRefund, bountyRefund, poolShare, totalRefund: feeRefund + bountyRefund + poolShare };
    });
  }

  const inTheMoney = survivors.length <= payouts.length;
  const alreadyPaid = finished.reduce((sum, place) => sum + (Number(place.payout) || 0), 0);
  return computeCancellationRefunds({
    phase: inTheMoney ? 'itm' : 'pre_itm',
    survivors,
    collectedPool: Math.max(0, poolFor(inTheMoney) - alreadyPaid),
    feePerPlayer: fee,
    nextPrize: inTheMoney ? (payouts[survivors.length - 1]?.amount || 0) : 0,
  });
}

/**
 * Bounty money no knockout has paid out belongs to the players still in: the undrawn envelopes of
 * a funded Mystery event, or an Ocean KO event's reserve. It is held apart from the prize pool and
 * from every seat's own bounty, so it is shared evenly, the odd chips going to the first refunds.
 */
export function shareUnpaidBounty(refunds, amount) {
  const unpaid = wholeChips(amount);
  if (!unpaid || !refunds.length) return refunds;
  const each = Math.floor(unpaid / refunds.length);
  return refunds.map((refund, i) => {
    const share = each + (i < unpaid % refunds.length ? 1 : 0);
    return { ...refund, bountyRefund: wholeChips(refund.bountyRefund) + share, totalRefund: refund.totalRefund + share };
  });
}

/**
 * An older (non-GG) format cancels through its own entry refunds, which give every player who
 * has not been paid a prize their buy-in back. What a final-table deal already fixed is settled
 * first, so those refunds see the finalists as paid:
 * - a deal by table vote paid its shares when it was made; the reserve it left is split by chips;
 * - a deal through the tournament controls fixed each finalist's award, which is paid when they
 *   finish. A finalist still in is owed that award, not their entry back.
 * `prizes` are credited as tournament prizes, `refunds` as cancellation refunds of the pool only.
 */
export function legacyDealSettlement({ survivors = [], tableDeal = null, mttDeal = null }) {
  if (tableDeal?.status === 'made') {
    const refunds = runningCancellationRefunds({ survivors, tableDeal })
      .map((r) => ({ ...r, feeRefund: 0, bountyRefund: 0, totalRefund: r.poolShare }));
    return { prizes: [], refunds };
  }
  if (mttDeal?.completed) {
    const prizes = survivors.map((player) => ({ id: player.id, amount: wholeChips(mttDealAward(mttDeal, player.id)) })).filter((prize) => prize.amount > 0);
    return { prizes, refunds: [] };
  }
  return { prizes: [], refunds: [] };
}

/**
 * Writes a cancellation in one step: the refunds, then whatever `finish` does (registrations,
 * phase entries, the event's status). All of it is committed or none of it, and each refund
 * carries a reference for this run of the event, so a cancellation that failed part-way and is
 * tried again cannot pay anyone twice. `credit(refund, reference)` must skip a reference it has
 * already written.
 */
export function commitCancellation(db, { tournamentId, run = '', refunds = [], credit, finish }) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const refund of refunds) {
      if (refund.totalRefund > 0) credit(refund, `cancel:${tournamentId}:${run}:${refund.id}`);
    }
    finish();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
