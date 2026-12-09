type PkoEvent = { mode?: string; bounty_variant?: string | null; payout_curve?: string; bounty?: number; buyin?: number; entrants?: number };
type PkoDetail = { bounties?: { highest: number; inPlay: number } } | null | undefined;
export type PkoRow = { label: string; value: string };

/** True for a progressive knockout: a bounty event on the GG curve or with the PKO variant. */
export function isProgressiveKnockout(t: PkoEvent): boolean {
  return t.mode === 'BOUNTY' && (t.bounty_variant === 'pko' || t.payout_curve === 'gg');
}

/**
 * GG's PKO lobby figures: the bounty pool (each entry's starting bounty) and, once play has
 * started, the largest bounty on a remaining player. `format` renders the event's unit.
 */
export function pkoBountyRows(t: PkoEvent, d: PkoDetail, format: (amount: number) => string): PkoRow[] {
  if (!isProgressiveKnockout(t)) return [];
  const starting = Number(t.bounty) || Math.floor((Number(t.buyin) || 0) / 2);
  const rows: PkoRow[] = [{ label: 'Total Bounty', value: format(starting * (Number(t.entrants) || 0)) }];
  if (d?.bounties) rows.push({ label: 'Highest Bounty', value: format(d.bounties.highest) });
  return rows;
}

type BountyEntryEvent = PkoEvent & { fee?: number; ruleset?: string | null };

/**
 * The rules line for a knockout entry: what goes to prizes, to bounties and to the fee. Null for
 * events without a bounty, and for the Short Deck PKO preset, whose rules already say it.
 */
export function bountyEntryRule(t: BountyEntryEvent, format: (amount: number) => string): string | null {
  const bounty = Number(t.bounty) || 0;
  if (bounty <= 0 || (t.mode !== 'BOUNTY' && t.mode !== 'MYSTERY') || t.ruleset === 'play_short_deck_pko') return null;
  const buyin = Number(t.buyin) || 0;
  const fee = Number(t.fee) || 0;
  return `Each entry costs ${format(buyin + fee)}: ${format(buyin - bounty)} goes to the prize pool, ${format(bounty)} to bounties, and ${format(fee)} is the fee.`;
}

type MysteryDetail = {
  envelopesRemaining?: number; highestRemaining?: number;
  mysteryPool?: { remainingCount: number; highestRemaining: number } | null;
} | null | undefined;

/** The lobby's "Mystery envelopes" value: envelopes left and the largest, from the live pool when there is one. */
export function mysteryEnvelopeValue(t: { payout_curve?: string; status?: string }, d: MysteryDetail, format: (amount: number) => string): string {
  const pool = d?.mysteryPool;
  if (pool) return pool.remainingCount > 0 ? `${pool.remainingCount} left · largest ${format(pool.highestRemaining)}` : 'None remaining';
  if (d?.envelopesRemaining) return `${d.envelopesRemaining} left · largest ${format(d.highestRemaining ?? 0)}`;
  if (t.status === 'completed') return 'None remaining';
  return t.payout_curve === 'gg' ? 'Open in the money' : 'Set after registration closes';
}
