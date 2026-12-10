// Telling a player about a Daily Leaderboard prize. Prizes are paid when the next point
// event settles the previous day, so the payout arrives silently mid-session; these helpers
// turn the ledger row into a bell item and a live event the app shows as a toast.

/** Prizes paid in the last week stay in the bell until the player marks them read. */
export const NOTICE_DAYS = 7;

const GAME_NAMES = Object.freeze({
  holdem: "Hold'em", omaha: 'PLO', omaha5: '5-Card PLO', omaha6: '6-Card PLO', shortdeck: 'Short Deck', rush: 'Fast Fold',
});
const MEMO = /^Daily Leaderboard (\w+):(\d+)\/(\d+) (\d{4}-\d{2}-\d{2}): #(\d+)$/;

const play = (cents) => `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Play`;
const stake = (cents) => (cents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** "Daily Leaderboard holdem:1000/2000 2026-12-08: #1" -> "#1 on the Hold'em 10/20 Daily Leaderboard for 8 Dec". */
export function prizeSummary(memo) {
  if (typeof memo !== 'string' || !memo) return 'Daily Leaderboard prize';
  const m = MEMO.exec(memo);
  if (!m) return memo;
  const [, game, sb, bb, day, place] = m;
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `#${place} on the ${GAME_NAMES[game] ?? game} ${stake(Number(sb))}/${stake(Number(bb))} Daily Leaderboard for ${date}`;
}

/** One bell item per prize, keyed by its ledger row so marking it read is permanent. */
export function prizeNoticeItem(row) {
  return {
    key: `prize:${row.id}`, kind: 'prize', icon: '🏅', title: `You won ${play(row.amount)}`,
    body: prizeSummary(row.memo), link: '/cashier', created_at: row.created_at,
  };
}

/** The live event sent the moment a prize is paid. */
export function prizeEvent(amount, memo) {
  return { type: 'daily_leaderboard_prize', amount, title: `You won ${play(amount)}`, body: prizeSummary(memo) };
}
