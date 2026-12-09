// SPDX-License-Identifier: AGPL-3.0-only
import { botName } from './table.js';

/** Countries spread across the scheduled-tournament bots, so a standings list is not one flag. */
const BOT_COUNTRIES = Object.freeze(['DE', 'GB', 'BR', 'CA', 'US', 'FR', 'ES', 'IT', 'NL', 'SE', 'PL', 'AR', 'MX', 'AU', 'RO', 'PT', 'AT', 'IE']);
const NAME_POOL_SIZE = 27;
const LEGACY_NICK = /^Tournament Bot \d+$/;

/** A poker nick and a country for the bot at `position` (0-based); past the name pool, names carry a number. */
export function rotationBotProfile(position) {
  const round = Math.floor(position / NAME_POOL_SIZE);
  return {
    nick: botName(position) + (round > 0 ? String(round + 1) : ''),
    country: BOT_COUNTRIES[(position * 7) % BOT_COUNTRIES.length],
  };
}

/** Rename bots still called "Tournament Bot N" from before they had poker nicks. Returns how many changed. */
export function renameLegacyRotationBots(db) {
  const rows = db.prepare('SELECT b.position, u.id, u.nick FROM play_rotation_bots b JOIN users u ON u.id = b.user_id').all();
  const update = db.prepare('UPDATE users SET nick = ?, country = ? WHERE id = ?');
  let renamed = 0;
  for (const row of rows) {
    if (!LEGACY_NICK.test(row.nick)) continue;
    const { nick, country } = rotationBotProfile(row.position);
    update.run(nick, country, row.id);
    renamed += 1;
  }
  return renamed;
}
