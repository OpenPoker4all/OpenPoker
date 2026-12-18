// SPDX-License-Identifier: AGPL-3.0-only
export function validateCashRake({ rakePercent, rakeCap }) {
  if (![1, 2, 3, 4, 5].includes(rakePercent) || !Number.isSafeInteger(rakeCap) || rakeCap < 1 || rakeCap > 9_000_000_000) {
    throw Object.assign(new Error('Choose 1%, 2%, 3%, 4% or 5% rake and a cap of 1–9,000,000,000 whole Cash Chips.'), { status: 400 });
  }
  return { rakePercent, rakeCap };
}

export function cashRakeConfig(row, getSetting) {
  const scoped = row.private && (row.chip_economy || row.play_money) && row.owner_id && row.game !== 'spingold' && !row.tournamentId;
  const cap = scoped && row.rake_cap != null ? row.rake_cap : getSetting('rake_cap', 300);
  return {
    rakePercent: scoped && row.rake_percent != null ? row.rake_percent : getSetting('rake_percent', 5),
    rakeCap: Number(cap) > 0 ? Number(cap) : 300,
  };
}

const rakeTerms = (percent, cap) => (percent <= 0 ? 'no rake' : `${percent}%${cap > 0 ? `, cap ${cap}` : ''}`);

/**
 * A Club card quoted a cash table's rake ({ percent, cap }, cap 0 = uncapped), or a buy-in
 * confirmation carries the terms its notice showed ({ ..., from: 'table' }). When the table now
 * takes more than those terms, the reason the player is not seated; otherwise null. An unreadable
 * quote is ignored, like a link that carries none.
 */
export function rakeAboveQuote({ rakePercent, rakeCap }, quote) {
  const shownPercent = Number(quote?.percent), shownCap = Number(quote?.cap ?? 0);
  if (!Number.isFinite(shownPercent) || !Number.isFinite(shownCap) || shownPercent < 0 || shownCap < 0) return null;
  if (rakePercent === undefined || rakePercent === null || !Number.isFinite(Number(rakePercent))) return null;
  const percent = Number(rakePercent), cap = Number(rakeCap) || 0;
  // A capped quote is beaten by a higher cap; an uncapped one never is.
  const capRaised = percent > 0 && shownCap > 0 && (cap <= 0 || cap > shownCap);
  if (percent <= shownPercent && !capRaised) return null;
  if (quote.from === 'table') {
    return `The rake changed again and is now ${rakeTerms(percent, cap)}. You were shown ${rakeTerms(shownPercent, shownCap)}. Taking a seat accepts the current rake.`;
  }
  return `The rake here is now ${rakeTerms(percent, cap)}. The Club page showed ${rakeTerms(shownPercent, shownCap)}. Taking a seat accepts the current rake.`;
}

/** The rake_notice fields for a seat held back by rakeAboveQuote, naming the live terms; null when none. */
export function rakeNoticeFor(table, quote) {
  const notice = rakeAboveQuote(table, quote);
  return notice ? { notice, rakePercent: Number(table.rakePercent), rakeCap: Number(table.rakeCap) || 0 } : null;
}
