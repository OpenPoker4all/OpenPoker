// Pure badge & format metadata helper for Desktop & Mobile tournament views.
// Keeps tournament rows readable down to 320px by capping inline badges cleanly.

export type TournamentBadge = {
  readonly key: string;
  readonly label: string;
  readonly tone: 'gold' | 'violet' | 'crimson' | 'emerald' | 'cyan' | 'amber' | 'slate';
};

export function bubbleProtectionText(t: { bubbleProtectedPlaces?: number }, registrationOpen: boolean): string {
  const count = t.bubbleProtectedPlaces;
  if (count == null) return '';
  if (registrationOpen) return 'At 10+ entries, protected early registrants get their buy-in and fee back on the bubble';
  if (!count) return 'Unavailable (requires at least 10 entries)';
  return count + (count === 1 ? ' place' : ' places') + ' outside the money — early registrants get their buy-in and fee back';
}

export function tournamentFormatBadges(t: any, max = 3): TournamentBadge[] {
  if (!t) return [];
  const badges: TournamentBadge[] = [];
  const mode = String(t.mode || '').toUpperCase();
  const variant = String(t.bounty_variant || '').toLowerCase();

  if (variant === 'ocean_ko') {
    badges.push({ key: 'ocean_ko', label: 'Ocean KO', tone: 'cyan' });
  } else if (variant === 'pko' || t.ruleset === 'play_short_deck_pko') {
    badges.push({ key: 'pko', label: 'PKO', tone: 'gold' });
  } else if (mode === 'BOUNTY') {
    badges.push({ key: 'bounty', label: 'Bounty', tone: 'gold' });
  }

  if (mode === 'MYSTERY' || t.ruleset === 'play_mystery_battle') {
    badges.push({ key: 'mystery', label: t.payout_curve === 'gg' ? 'Mystery ITM' : 'Mystery', tone: 'violet' });
  }
  if (mode === 'SHOOTOUT') badges.push({ key: 'shootout', label: 'Shootout', tone: 'crimson' });
  if (mode === 'FLIPOUT') badges.push({ key: 'flipout', label: 'Flipout', tone: 'crimson' });
  if (t.ruleset === 'play_flip_go') badges.push({ key: 'flipgo', label: 'Flip & Go', tone: 'crimson' });
  if (mode === 'SATELLITE') {
    badges.push({
      key: 'sat',
      label: t.structure_type === 'aof_step' ? 'Step AoF' : t.target_buyin > 0 ? 'Multi-Seat Sat' : 'Satellite',
      tone: 'amber',
    });
  }
  if ((Number(t.n_stacks) || 1) > 1) badges.push({ key: 'nstack', label: `${t.n_stacks}-Stack`, tone: 'emerald' });
  if (Number(t.rebuy_max) !== 0) {
    badges.push({ key: 'rebuy', label: Number(t.addon_chips) > 0 ? 'Rebuy+Add-On' : 'Rebuy', tone: 'emerald' });
  } else if (Number(t.reentry_max) < 0) {
    badges.push({ key: 'reentry', label: 'Unl. Re-Entry', tone: 'slate' });
  } else if (Number(t.reentry_max) > 0) {
    badges.push({ key: 'reentry', label: `${t.reentry_max}× Re-Entry`, tone: 'slate' });
  }
  if (t.phase_type === 'day1') badges.push({ key: 'day1', label: 'Day 1', tone: 'amber' });
  if (t.phase_type === 'final') badges.push({ key: 'final', label: 'Final Phase', tone: 'gold' });
  if (t.featured_final_table) badges.push({ key: 'fft', label: 'FFT', tone: 'gold' });
  if (t.time_limit_min > 0) badges.push({ key: 'survival', label: `${t.time_limit_min}m Survival`, tone: 'crimson' });
  if (t.bubbleProtectedPlaces > 0) badges.push({ key: 'bubble', label: 'Bubble Prot.', tone: 'emerald' });
  if (t.structure_type && t.structure_type !== 'aof_step') badges.push({ key: 'bbante', label: 'BB Ante', tone: 'slate' });

  return badges.slice(0, max);
}
