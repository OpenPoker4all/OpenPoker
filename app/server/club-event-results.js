// SPDX-License-Identifier: AGPL-3.0-only
// Who finished where in a club's Cash Chip event. The room that ranked the field is retired when the event
// ends, and a place outside the money leaves no payment behind, so the places are kept here. What each player
// won is read from the club's own chip journal, never stored twice.
const PODIUM = 3;

export function createClubEventResults(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS organizer_event_places (
    tournament_id TEXT NOT NULL, place INTEGER NOT NULL CHECK(place>0), user_id INTEGER NOT NULL,
    PRIMARY KEY(tournament_id,place), UNIQUE(tournament_id,user_id)
  )`);
  /** Runs in the transaction that settles the event. `finished` holds every player but the winner. */
  const record = (tournamentId, winnerId, finished) => {
    const insert = db.prepare('INSERT INTO organizer_event_places VALUES(?,?,?) ON CONFLICT DO NOTHING');
    insert.run(tournamentId, 1, winnerId);
    for (const player of finished) if (player.place > 1 && player.id !== winnerId) insert.run(tournamentId, player.place, player.id);
  };
  /** The standings of a finished event, best place first, or null when none were kept. */
  const standings = (event) => {
    const rows = db.prepare(`SELECT p.place,p.user_id id,u.nick FROM organizer_event_places p JOIN users u ON u.id=p.user_id
      WHERE p.tournament_id=? ORDER BY p.place`).all(event.id);
    if (!rows.length) return null;
    // ';' follows ':', so the range holds exactly the references that start with this event's prefix.
    const won = db.prepare(`SELECT to_account account,kind,SUM(amount) amount FROM organizer_chip_journals
      WHERE organizer_id=? AND kind IN ('event_award','bounty_award') AND reference>=? AND reference<?
      GROUP BY to_account,kind`).all(event.owner_id, `event:${event.id}:`, `event:${event.id};`);
    const amounts = new Map(won.map((row) => [`${row.kind}:${row.account}`, row.amount]));
    const seated = event.mode !== 'SATELLITE' ? null : new Set(db.prepare(
      "SELECT user_id FROM organizer_chip_satellite_awards WHERE source_tournament_id=? AND outcome='seat'").all(event.id).map((row) => row.user_id));
    const knockouts = event.mode === 'BOUNTY' || event.mode === 'MYSTERY';
    return rows.map(({ place, id, nick }) => ({
      id, nick, rank: place, stack: 0, table: null, isBot: false, finished: true,
      payout: amounts.get(`event_award:wallet:${id}`) || 0,
      ...(knockouts ? { bounty: amounts.get(`bounty_award:wallet:${id}`) || 0 } : {}),
      ...(seated?.has(id) ? { ticket: event.ticket || 'Satellite ticket' } : {}),
    }));
  };
  const podium = (event) => (standings(event) || []).slice(0, PODIUM).map(({ rank, nick, payout }) => ({ place: rank, nick, payout }));
  return { record, standings, podium };
}
