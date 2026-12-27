// SPDX-License-Identifier: AGPL-3.0-only
// What a simulated player does with a table state, and how a run is judged. No I/O here.

/** The turn a state offers this player, or null. */
export function turnFor(state, userId) {
  if (!state || state.actor !== userId || state.street === 'ended') return null;
  const me = state.players.find((p) => p.id === userId);
  if (!me || me.folded || me.allIn) return null;
  return { handNo: state.handNo, turnNo: state.turnNo, me, toCall: Math.max(0, state.currentBet - me.bet) };
}

/** Mostly passive play with some folds and minimum raises: hands reach the later streets, as at a social table. */
export function chooseAction(state, turn, roll = Math.random()) {
  if (turn.toCall === 0) {
    const target = state.currentBet + state.minRaise;
    if (roll < 0.15 && !state.raiseLocked && target < turn.me.stack + turn.me.bet) return { action: 'raise', amount: target };
    return { action: 'check' };
  }
  if (roll < 0.35) return { action: 'fold' };
  const target = state.currentBet + state.minRaise;
  if (roll > 0.92 && !state.raiseLocked && target < turn.me.stack + turn.me.bet) return { action: 'raise', amount: target };
  return { action: 'call' };
}

export function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => (sorted.length ? Math.round(sorted[Math.ceil(q * sorted.length) - 1] * 10) / 10 : null);
  return { count: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

/** Limits a run must stay within. A tenth of a second feels immediate; a quarter is still smooth. */
export const LIMITS = Object.freeze({
  actionP95Ms: 250, actionP99Ms: 1000, lobbyP95Ms: 1000, loopBusyPercent: 70, generatorLoopP99Ms: 50,
});

/** Every reason a run fails its limits, and whether the load generator itself was too slow to trust. */
export function judge(result, limits = LIMITS) {
  const failures = [];
  const over = (label, value, limit) => { if (value === null || value > limit) failures.push(`${label}: ${value} (limit ${limit})`); };
  over('action p95 ms', result.actionMs.p95, limits.actionP95Ms);
  over('action p99 ms', result.actionMs.p99, limits.actionP99Ms);
  over('lobby p95 ms', result.lobbyMs.p95, limits.lobbyP95Ms);
  over('server loop busy %', result.server.loopBusyPercent, limits.loopBusyPercent);
  for (const [label, count] of Object.entries(result.mustBeZero)) if (count !== 0) failures.push(`${label}: ${count}`);
  return { pass: failures.length === 0, failures, trustworthy: result.generatorLoopP99Ms <= limits.generatorLoopP99Ms };
}
