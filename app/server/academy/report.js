// SPDX-License-Identifier: AGPL-3.0-only
const streets = ['Preflop', 'Flop', 'Turn', 'River'];
const card = (c) => '23456789TJQKA'[c % 13] + '♠♥♦♣'[Math.floor(c / 13)];
const txt = (a) => a.map(card).join(' '),
  pct = (n) => (100 * n).toFixed(1) + '%',
  zone = (n) => (n <= 3 ? 'ITM · top three' : n === 4 ? 'Bubble' : 'Outside top three');
export function explain(a) {
  const head =
    streets[a.street] +
    ' · ' +
    a.name +
    ' (' +
    a.position +
    ') · ' +
    txt(a.hole) +
    ' · ' +
    a.label +
    '\nBoard ' +
    (txt(a.board) || 'none') +
    ' · Pot ' +
    a.pot +
    ' · To call ' +
    a.price +
    ' · Blinds ' +
    a.bb / 2 +
    '/' +
    a.bb +
    ' · Stack ' +
    a.stack +
    ' (' +
    (a.stack / a.bb).toFixed(1) +
    ' BB) · Started ' +
    a.rank +
    ' of ' +
    a.left +
    ' · ' +
    zone(a.left);
  if (!a.probs) return head;
  const r = a.read;
  const reads = r
    ? 'Last aggressor ' +
      r.name +
      ' over ' +
      r.hands +
      ' prior hands. VPIP ' +
      (r.hands ? pct(r.vpip) : '—') +
      ', preflop raises ' +
      (r.hands ? pct(r.pfr) : '—') +
      '. ' +
      (r.hands < 5
        ? 'Too few hands to adjust.'
        : a.caution > 0
          ? 'I reduced calls and raises against a rare raiser.'
          : a.caution < 0
            ? 'I widened against frequent raises.'
            : 'No frequency adjustment.')
    : 'No earlier bettor on this street.';
  const mix = a.probs
    .map((v, i) => [v, ['fold', a.price ? 'call' : 'check', 'sized bet/raise', 'shove'][i]])
    .filter((x) => x[0] > 0)
    .sort((a, b) => b[0] - a[0]);
  return (
    head +
    '\nI play a ' +
    a.style.toLowerCase() +
    ' style. I rated this hand ' +
    a.power +
    '/4 on my strength scale. ' +
    (a.price ? 'The call cost ' + pct(a.odds) + ' of the pot after calling. ' : 'Checking was free. ') +
    (a.short ? 'At 10 BB or less I favor shoving more often. ' : '') +
    (a.late ? 'Late position increased my raising tendency. ' : '') +
    (a.pressure > 0
      ? 'I tightened up on the bubble with a shorter stack behind in the standings. '
      : a.pressure < 0
        ? 'Inside the top three I loosened up. '
        : '') +
    '\n' +
    reads +
    '\nMy decision mix after ' +
    a.seen +
    ' similar training decisions was ' +
    mix.map((x) => x[1] + ' ' + pct(x[0])).join(', ') +
    '. The selected line had a ' +
    pct(a.probs[a.action]) +
    ' chance.' +
    '\nPersonality · aggression ' +
    pct(a.aggression) +
    ', looseness ' +
    pct(a.looseness) +
    ', bluff tendency ' +
    pct(a.bluff) +
    '. Learned score offsets for fold / check or call / bet or raise / shove: ' +
    a.weights.map((w) => w.toFixed(2)).join(' / ') +
    '.'
  );
}
export function handText(h, name = '') {
  return (
    'Hand ' +
    h.number +
    ' · Blinds ' +
    h.bb / 2 +
    '/' +
    h.bb +
    ' · Board ' +
    (txt(h.board) || 'none') +
    '\n' +
    h.results
      .map(
        (r) =>
          r.name +
          ' ' +
          r.position +
          ' ' +
          txt(r.hole) +
          ' ' +
          (r.net > 0 ? '+' : '') +
          r.net +
          ' → ' +
          r.stack,
      )
      .join(' | ') +
    '\n\n' +
    h.actions
      .map((a) =>
        !name || a.name === name ? explain(a) : streets[a.street] + ' · ' + a.name + ' ' + a.label,
      )
      .join('\n\n')
  );
}
const notes =
  'VPIP counts hands with voluntary preflop investment. PFR counts hands raised preflop. Reads use only this tournament. The strength scale is a heuristic, not win probability. A sized raise draws a random pot fraction, subject to minimum raise and stack limits. Multiple lines can result in an all-in. No payout-equity solver is used.';
export function report(g) {
  return (
    'Beat the Bots · No-Limit Texas Hold’em\n' +
    g.standings.map((x) => x.place + '. ' + x.name).join('   ') +
    '\n' +
    notes +
    '\n\n' +
    g.reviews.map((h) => handText(h)).join('\n\n──────────\n\n')
  );
}
