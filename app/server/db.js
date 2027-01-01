import { houseBotTarget } from './house-bots.js';
import { lowerOpenPlayerLimits } from './tournament-capacity.js';
import { migratePlayWallet, usesFormatPlayWallet } from './play-wallet.js';
import { installPlayBounty } from './short-deck-bounty.js';
import { seedGgTournaments } from './gg-tournament-catalog.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { writeTogether } from './write-groups.js';
import { ensureFinalStandings } from './final-standings.js';
import { migrateIdentity } from './identity-migrations.js';
import { registerSatelliteTarget, retryStuckSatelliteSeats, refundSatelliteSeats, cashOutStrandedSatelliteSeats, convertSpareHouseSeats } from './satellite-target.js';
import { ensureTicketTable, redeemTicketForEntry, restoreTicketForEntry } from './typed-tickets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.GGPOKER_DATA || path.join(__dirname, 'data');

import fs from 'node:fs';
import { applyPendingRestore } from './admin-restore.js';
import { SPIN_SEATS, SPIN_STAKES, spinSmallBlinds } from './spin.js';
import { publicSpinProduct } from './spin-products.js';
import { RUSH_LOBBY_INDEXES } from './rush-lobby.js';
import { disableBattleRoyaleTables } from './battleroyale.js';
import { ensureRouletteHistorySchema, recordRouletteSpin } from './roulette-history.js';
fs.mkdirSync(DATA_DIR, { recursive: true });

// A restore queued from the admin console is applied here, before the live DB is opened.
export const RESTORE_RESULT = applyPendingRestore({ dataDir: DATA_DIR });

export const db = new DatabaseSync(path.join(DATA_DIR, 'ggpoker.db'));
// Several processes (the server, backups, the parallel test runner) open this file; wait for a
// writer instead of failing at once with "database is locked".
const BUSY_TIMEOUT_MS = 5000;
db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
db.exec('PRAGMA journal_mode = WAL;');

/** For seeding only: it holds the main thread. Requests use password-work.js. */
export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function checkPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = scryptSync(String(password), salt, 32);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function init() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT UNIQUE NOT NULL,
    nick TEXT NOT NULL,
    password TEXT NOT NULL,
    email TEXT,
    avatar TEXT DEFAULT '',
    balance INTEGER NOT NULL DEFAULT 0,          -- USD play money, in cents
    play_chips INTEGER NOT NULL DEFAULT 0,       -- P$
    tickets INTEGER NOT NULL DEFAULT 0,          -- T$
    gems INTEGER NOT NULL DEFAULT 0,             -- ocean gems / XP currency
    xp INTEGER NOT NULL DEFAULT 0,
    vip_level INTEGER NOT NULL DEFAULT 1,
    vip_points INTEGER NOT NULL DEFAULT 0,
    elo INTEGER NOT NULL DEFAULT 1000,
    is_admin INTEGER NOT NULL DEFAULT 0,
    banned INTEGER NOT NULL DEFAULT 0,
    chat_muted INTEGER NOT NULL DEFAULT 0,
    country TEXT DEFAULT 'RO',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_login TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    device TEXT DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS tables (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    game TEXT NOT NULL,             -- holdem | omaha | omaha5 | omaha6 | shortdeck | rush | aof | spingold | battleroyale | flipandgo
    category TEXT NOT NULL,         -- Diamond | Platinum | Gold | Silver ...
    sb INTEGER NOT NULL,
    bb INTEGER NOT NULL,
    ante INTEGER NOT NULL DEFAULT 0,
    min_buyin INTEGER NOT NULL,
    max_buyin INTEGER NOT NULL,
    seats INTEGER NOT NULL DEFAULT 6,
    speed TEXT DEFAULT 'Normal',
    featured INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    min_players INTEGER NOT NULL DEFAULT 2,
    sort INTEGER NOT NULL DEFAULT 0,
    owner_id INTEGER,
    private INTEGER NOT NULL DEFAULT 0,
    bomb_pot INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS hands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hand_no INTEGER NOT NULL,
    table_id TEXT,
    table_name TEXT,
    game TEXT,
    players TEXT,       -- json
    board TEXT,
    pot INTEGER,
    result TEXT,        -- json
    hero_cards TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER NOT NULL,
    target_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    hand_id TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    resolved_at TEXT
  );
  CREATE TABLE IF NOT EXISTS elo_ratings (
    user_id INTEGER NOT NULL,
    game TEXT NOT NULL,
    elo INTEGER NOT NULL DEFAULT 1000,
    PRIMARY KEY (user_id, game)
  );
  CREATE TABLE IF NOT EXISTS elo_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    hand_id TEXT,
    delta INTEGER NOT NULL,
    before INTEGER NOT NULL,
    after INTEGER NOT NULL,
    game TEXT NOT NULL DEFAULT 'all',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS notification_reads (
    user_id INTEGER NOT NULL,
    item_key TEXT NOT NULL,
    read_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, item_key)
  );
  CREATE TABLE IF NOT EXISTS direct_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_id INTEGER NOT NULL,
    to_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS bonus_claims (
    user_id INTEGER NOT NULL,
    claim_key TEXT NOT NULL,
    amount INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, claim_key)
  );
  CREATE TABLE IF NOT EXISTS table_mutes (
    table_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (table_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS tournaments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    game TEXT DEFAULT 'holdem',
    buyin INTEGER NOT NULL,
    fee INTEGER NOT NULL DEFAULT 0,
    gtd INTEGER NOT NULL DEFAULT 0,
    start_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'registering',
    max_players INTEGER NOT NULL DEFAULT 1000,
    entrants INTEGER NOT NULL DEFAULT 0,
    starting_stack INTEGER NOT NULL DEFAULT 10000,
    blind_speed INTEGER NOT NULL DEFAULT 8,
    late_reg INTEGER NOT NULL DEFAULT 90,
    format TEXT DEFAULT 'NLH',
    mode TEXT DEFAULT 'STANDARD',
    ruleset TEXT,
    chip_economy INTEGER NOT NULL DEFAULT 0,
    bounty INTEGER DEFAULT 0,
    ticket TEXT DEFAULT '',
    target_tournament_id TEXT,
    banner TEXT DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    owner_id INTEGER,
    private INTEGER NOT NULL DEFAULT 0,
    bomb_pot INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS tournament_invites (tournament_id TEXT PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE, token TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS tourney_award_entries (
    tournament_id INTEGER NOT NULL, user_id INTEGER NOT NULL, entry_id TEXT,
    PRIMARY KEY(tournament_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS tourney_regs (
    tournament_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (tournament_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS cancelled_flights (
    table_id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL,
    former_seats TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tourney_state (
    tournament_id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS go_deals (event TEXT PRIMARY KEY, receipt TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS go_bust_groups(event TEXT NOT NULL,player INTEGER NOT NULL,group_no INTEGER NOT NULL,PRIMARY KEY(event,player));
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,           -- deposit | withdraw | buyin | win | claim | admin | rake
    currency TEXT NOT NULL DEFAULT 'USD',
    amount INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    memo TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS flip_play_entries (
    id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    flight INTEGER NOT NULL CHECK (flight BETWEEN 1 AND 8),
    stack_no INTEGER NOT NULL CHECK (stack_no BETWEEN 1 AND 5),
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL DEFAULT 'PLAY',
    status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid','refunded','consumed')),
    reference TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (currency='PLAY')
  );
  CREATE UNIQUE INDEX IF NOT EXISTS flip_active_stack ON flip_play_entries(tournament_id,user_id,flight,stack_no) WHERE status<>'refunded';
  CREATE INDEX IF NOT EXISTS idx_flip_play_entries_event ON flip_play_entries(tournament_id, flight, status);
  CREATE TABLE IF NOT EXISTS missions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    goal INTEGER NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    reward INTEGER NOT NULL,
    reward_kind TEXT NOT NULL DEFAULT 'USD',
    claimed INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS banners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slot TEXT NOT NULL,           -- home | tournaments | slots | casino | cashier
    title TEXT,
    subtitle TEXT,
    image TEXT,
    link TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    nick TEXT,
    table_id TEXT,
    channel TEXT DEFAULT 'lobby',
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS brand_assets (
    slot TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS friend_requests (
    from_id INTEGER NOT NULL,
    to_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (from_id, to_id)
  );
  CREATE TABLE IF NOT EXISTS friends (
    user_id INTEGER NOT NULL,
    friend_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, friend_id)
  );
  CREATE TABLE IF NOT EXISTS player_notes (
    user_id INTEGER NOT NULL,
    target TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'yellow',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, target)
  );
  CREATE TABLE IF NOT EXISTS daily_claims (
    user_id INTEGER NOT NULL,
    day TEXT NOT NULL,
    amount INTEGER NOT NULL,
    PRIMARY KEY (user_id, day)
  );
  CREATE TABLE IF NOT EXISTS user_settings (
    user_id INTEGER PRIMARY KEY,
    json TEXT NOT NULL DEFAULT '{}'
  );
  `);

  const tournamentColumns = new Set(db.prepare('PRAGMA table_info(tournaments)').all().map(c => c.name));
  for (const key of ['reentry_max','rebuy_max','rebuy_until_level','addon_chips','addon_fee','reload_pool','itm_closed']) {
    if (!tournamentColumns.has(key)) db.exec('ALTER TABLE tournaments ADD COLUMN ' + key + ' INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(tourney_award_entries)').all().some(c => c.name === 'entry_count'))
    db.exec('ALTER TABLE tourney_award_entries ADD COLUMN entry_count INTEGER NOT NULL DEFAULT 1');
  // Multi-stage formats key flights, bounty draws and tickets by one immutable event ID.
  db.exec(`CREATE TRIGGER IF NOT EXISTS format_event_identity BEFORE UPDATE OF status ON tournaments
    WHEN OLD.ruleset IN ('play_flip_go','play_mystery_battle','play_target_satellite','play_short_deck_pko')
      AND OLD.status IN ('completed','cancelled') AND NEW.status IN ('registering','running')
    BEGIN SELECT RAISE(ABORT, 'Create a new tournament ID for a finished format event'); END;
    CREATE TRIGGER IF NOT EXISTS format_event_archive BEFORE DELETE ON tournaments
    WHEN OLD.ruleset IN ('play_flip_go','play_mystery_battle','play_target_satellite','play_short_deck_pko')
    BEGIN SELECT RAISE(ABORT, 'Archive format events to preserve their history'); END;
    DROP TRIGGER IF EXISTS format_event_key;
    CREATE TRIGGER format_event_key BEFORE UPDATE OF id,ruleset ON tournaments
    WHEN OLD.ruleset IN ('play_flip_go','play_mystery_battle','play_target_satellite','play_short_deck_pko')
      AND (NEW.id<>OLD.id OR NEW.ruleset<>OLD.ruleset)
    BEGIN
      SELECT RAISE(ABORT, 'Format event identity is immutable')
      WHERE NEW.id<>OLD.id
        OR OLD.status<>'registering'
        OR COALESCE(OLD.entrants,0)<>0
        OR EXISTS (SELECT 1 FROM tourney_regs WHERE tournament_id=OLD.id)
        OR EXISTS (SELECT 1 FROM tourney_award_entries WHERE tournament_id=OLD.id AND entry_id IS NOT NULL);
    END`);
  // An event opened again keeps its ID, and can keep its start time. Each run carries a name of its own,
  // given when the row is made, again whenever a finished event is opened, and again whenever its start
  // moves (a house event that does not fill goes to its next daily start with its status unchanged),
  // whichever statement does it. An action that names the run it was decided on is refused once that run is over.
  if (!tournamentColumns.has('run_id')) db.exec("ALTER TABLE tournaments ADD COLUMN run_id TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TRIGGER IF NOT EXISTS tournament_run_named AFTER INSERT ON tournaments
    BEGIN UPDATE tournaments SET run_id=lower(hex(randomblob(8))) WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS tournament_run_renamed AFTER UPDATE OF status ON tournaments
    WHEN OLD.status IN ('completed','cancelled') AND NEW.status IN ('registering','running')
    BEGIN UPDATE tournaments SET run_id=lower(hex(randomblob(8))) WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS tournament_run_moved AFTER UPDATE OF start_at ON tournaments
    WHEN OLD.start_at IS NOT NEW.start_at
    BEGIN UPDATE tournaments SET run_id=lower(hex(randomblob(8))) WHERE id=NEW.id; END`);
  db.exec("UPDATE tournaments SET run_id=lower(hex(randomblob(8))) WHERE run_id=''");
  ensureFinalStandings(db);
  // Awards are paid once per key, and their keys carry the run's start time. A run that could have a start an
  // earlier one had (opened again unmoved, or moved back after paying something) also carries award_run. Every other run keeps the
  // plain key, so an event in play across an update is never paid twice. Do not go back to an older build while
  // an event opened again is in play: that build would not know the longer keys.
  if (!tournamentColumns.has('award_run')) db.exec("ALTER TABLE tournaments ADD COLUMN award_run TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TRIGGER IF NOT EXISTS tournament_award_run_reopened AFTER UPDATE OF status ON tournaments
    WHEN OLD.status IN ('completed','cancelled') AND NEW.status IN ('registering','running') AND NEW.start_at IS OLD.start_at
    BEGIN UPDATE tournaments SET award_run=lower(hex(randomblob(4))) WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS tournament_award_run_moved_back AFTER UPDATE OF start_at ON tournaments
    WHEN NEW.status='registering' AND julianday(NEW.start_at) < julianday(OLD.start_at)
      AND EXISTS (SELECT 1 FROM transactions WHERE tournament_id=NEW.id AND amount>0)
    BEGIN UPDATE tournaments SET award_run=lower(hex(randomblob(4))) WHERE id=NEW.id; END`);
  // Recurrence and admin reopen reuse the event ID. Reset the prior run atomically
  // with the status change; its immutable wallet receipts remain available.
  db.exec(`CREATE TRIGGER IF NOT EXISTS tournament_new_run AFTER UPDATE OF status ON tournaments
    WHEN OLD.status IN ('completed','cancelled') AND NEW.status IN ('registering','running')
    BEGIN
      UPDATE tournaments SET reload_pool=0, itm_closed=0 WHERE id=NEW.id;
      DELETE FROM tourney_award_entries WHERE tournament_id=NEW.id;
      DELETE FROM tourney_state WHERE tournament_id=NEW.id;
    END`);
  if (!db.prepare('PRAGMA table_info(tourney_regs)').all().some(c => c.name === 'entry_id'))
    db.exec('ALTER TABLE tourney_regs ADD COLUMN entry_id TEXT');
  if (!db.prepare('PRAGMA table_info(hands)').all().some(c => c.name === 'tournament_id'))
    db.exec('ALTER TABLE hands ADD COLUMN tournament_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_hands_tournament ON hands(tournament_id, id)');
  if (!db.prepare('PRAGMA table_info(tournaments)').all().some(c => c.name === 'ruleset'))
    db.exec('ALTER TABLE tournaments ADD COLUMN ruleset TEXT');
  db.exec('INSERT OR IGNORE INTO tourney_award_entries(tournament_id,user_id,entry_id) SELECT tournament_id,user_id,entry_id FROM tourney_regs WHERE entry_id IS NOT NULL');
  try { db.exec('ALTER TABLE hands ADD COLUMN actions TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tables ADD COLUMN owner_id INTEGER'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tables ADD COLUMN private INTEGER DEFAULT 0'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tables ADD COLUMN bomb_pot INTEGER DEFAULT 0'); } catch { /* already exists */ }
  // Owner-set seconds per decision (null = default 15 s).
  try { db.exec('ALTER TABLE tables ADD COLUMN action_seconds INTEGER'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tables ADD COLUMN spin_product TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tables ADD COLUMN rake_percent INTEGER CHECK(rake_percent IN (1,2,3,4,5))'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tables ADD COLUMN rake_cap INTEGER CHECK(rake_cap BETWEEN 1 AND 9000000000)'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE reports ADD COLUMN hand_id TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE hands ADD COLUMN hand_id TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE hands ADD COLUMN meta TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE hands ADD COLUMN tournament_id TEXT'); } catch { /* already exists */ }
  try { db.exec("ALTER TABLE elo_history ADD COLUMN game TEXT NOT NULL DEFAULT 'all'"); } catch { /* already exists */ }
  try { db.exec("ALTER TABLE sessions ADD COLUMN device TEXT DEFAULT ''"); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE users ADD COLUMN deleted_at TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE users ADD COLUMN chat_muted INTEGER DEFAULT 0'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE users ADD COLUMN staff_role TEXT'); } catch { /* already exists */ }
  try { db.exec("ALTER TABLE chat_messages ADD COLUMN kind TEXT DEFAULT 'chat'"); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE users ADD COLUMN elo INTEGER DEFAULT 1000'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN table_size INTEGER NOT NULL DEFAULT 6 CHECK(table_size IN (6,8,9))'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN break_every_min INTEGER'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN break_len_min INTEGER'); } catch { /* already exists */ }
  try { db.exec("ALTER TABLE tournaments ADD COLUMN mode TEXT DEFAULT 'STANDARD'"); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN bounty INTEGER DEFAULT 0'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN late_reg INTEGER DEFAULT 90'); } catch { /* already exists */ }
  try { db.exec("ALTER TABLE tournaments ADD COLUMN ticket TEXT DEFAULT ''"); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN target_tournament_id TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN owner_id INTEGER'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE tournaments ADD COLUMN private INTEGER DEFAULT 0'); } catch { /* already exists */ }
  renameBrandNames();
  db.exec("UPDATE tournaments SET mode='FLIP' WHERE name LIKE 'Quick Flip%' AND (mode IS NULL OR mode='STANDARD')");
  db.exec("UPDATE tournaments SET mode='BOUNTY', bounty=500 WHERE name LIKE 'Bounty Hunters%' AND (mode IS NULL OR mode='STANDARD')");
  db.exec("UPDATE tournaments SET mode='MYSTERY', bounty=1000 WHERE name LIKE 'Mystery Bounty%' AND (mode IS NULL OR mode='STANDARD')");
  try { db.exec('ALTER TABLE transactions ADD COLUMN session_id TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE transactions ADD COLUMN reference TEXT'); } catch { /* already exists */ }
  try { db.exec('ALTER TABLE transactions ADD COLUMN tournament_id TEXT'); } catch { /* already exists */ }
  const refIndex = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_transactions_reference'").get();
  if (refIndex && /WHERE/i.test(refIndex.sql || '')) db.exec('DROP INDEX idx_transactions_reference');
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_reference ON transactions(user_id, reference)");
  db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_tournament ON transactions(tournament_id,kind,user_id) WHERE tournament_id IS NOT NULL');
  db.exec("CREATE INDEX IF NOT EXISTS idx_transactions_session ON transactions(session_id)");
  db.exec(`CREATE TABLE IF NOT EXISTS player_claims (
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    period_key TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    claimed INTEGER NOT NULL DEFAULT 0,
    amount INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, kind, period_key)
  )`);
  db.prepare(`INSERT OR IGNORE INTO player_claims (user_id, kind, period_key, progress, claimed, amount)
    SELECT user_id,
      CASE WHEN day = 'honey-welcome' OR day LIKE 'honey-%' THEN 'honeymoon'
           WHEN day LIKE 'care-%' THEN 'ggcare' ELSE 'daily' END,
      CASE WHEN day = 'honey-welcome' THEN 'welcome'
           WHEN day LIKE 'honey-%' THEN substr(day, 7)
           WHEN day LIKE 'care-%' THEN substr(day, 6) ELSE day END,
      0, 1, amount
    FROM daily_claims`).run();
  if (!db.prepare('PRAGMA table_info(sessions)').all().some(col => col.name === 'device_id')) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('ALTER TABLE sessions ADD COLUMN device_id TEXT');
      const update = db.prepare('UPDATE sessions SET token = ?, device_id = ? WHERE token = ?');
      for (const {token} of db.prepare('SELECT token FROM sessions').all()) {
        update.run(sessionHash(token), randomUUID(), token);
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_device ON sessions(device_id)');
  db.exec("DELETE FROM sessions WHERE julianday(expires_at) <= julianday('now')");
  db.exec('CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id, id)');
  ensureRouletteHistorySchema(db);
  // Older databases allowed multiple devices. Break same-second ties by insertion order.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_sessions_one_user'").get()) {
    walletWrite(() => db.exec(`
      DELETE FROM sessions WHERE rowid IN (
        SELECT rowid FROM (
          SELECT rowid, row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC, rowid DESC) AS position
          FROM sessions
        ) WHERE position > 1
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_one_user ON sessions(user_id);
      DROP INDEX IF EXISTS idx_sessions_user;
    `));
  }
  // Messages reads one person's conversations through these: what they sent and what they received.
  db.exec('CREATE INDEX IF NOT EXISTS idx_dm_sent ON direct_messages(from_id, to_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_dm_received ON direct_messages(to_id, from_id, read_at)');
  // The lobby's recent winners (recent-winners.js) read the newest tournament wins.
  db.exec("CREATE INDEX IF NOT EXISTS idx_transactions_tourney_win ON transactions(id) WHERE kind='tourney_win'");
  for (const index of RUSH_LOBBY_INDEXES) db.exec(index);
  // Lobby AvgPot/VPIP/H-hr read the newest hands per table (table-stats.js).
  db.exec('CREATE INDEX IF NOT EXISTS idx_hands_table ON hands(table_id, id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_hands_tournament ON hands(tournament_id, id)');
  // Ocean ladder (Fish to Shark): Play Money bet in poker at cash tables.
  try { db.exec('ALTER TABLE users ADD COLUMN pm_played INTEGER NOT NULL DEFAULT 0'); } catch { /* already exists */ }
  // Water Points (GGPoker's Tide Points with Play Money): 1 per cent of rake paid at Play Money cash tables.
  try { db.exec('ALTER TABLE users ADD COLUMN ocean_points INTEGER NOT NULL DEFAULT 0'); } catch { /* already exists */ }
  // Trophies: bought with Play Money above the 10,000 reload ceiling; their points rank the Play Money leaderboard.
  try { db.exec('ALTER TABLE users ADD COLUMN trophy_points INTEGER NOT NULL DEFAULT 0'); } catch { /* already exists */ }
  db.exec(`CREATE TABLE IF NOT EXISTS trophies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    cost INTEGER NOT NULL,
    points INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS trophies_user ON trophies(user_id);`);
  migrateIdentity(db);
  // Existing negative wallets may recover incrementally, but cannot go further into debt.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS user_wallet_floor_insert BEFORE INSERT ON users
    WHEN NEW.balance < 0 OR NEW.gems < 0
    BEGIN SELECT RAISE(ABORT, 'wallet floor'); END;
    CREATE TRIGGER IF NOT EXISTS user_wallet_floor_update BEFORE UPDATE OF balance,gems ON users
    WHEN NEW.balance < min(0, OLD.balance) OR NEW.gems < min(0, OLD.gems)
    BEGIN SELECT RAISE(ABORT, 'wallet floor'); END;
  `);
  const count = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (!count) seed();
  ensurePloVariants();
  ensureRushLadder();
  ensureSpinTables();
  disableBattleRoyaleTables(db);
  ensureSeries();
  installPlayBounty(db);
  seedGgTournaments(db);
}

// OpenPlayers display names replace the GGPoker product names stored by older seeds. Pairs run in
// order (the exact uppercase/series forms before the bare words); no new name contains an
// old one, so a second boot changes nothing. Ids, game keys and modes are not touched.
export const BRAND_RENAMES = Object.freeze([
  ['Rush & Cash', 'Fast Fold'],
  ['Spin & Gold', 'Jackpot SNG'],
  ['Mystery Battle Royale', 'Battle Royale'],
  ['Flip & Go', 'Quick Flip'],
  ['Fish Buffet', 'Prize Wheel'],
  ['GG Care', 'Player Care'],
  ['DanGG Rewards', 'OpenPlayers Rewards'],
  ['#ThanksDanGG', '#ThanksOpenPlayers'],
  ['DanGG Cheers', 'OpenPlayers Cheers'],
  ['Ocean Rewards', 'OpenPlayers Rewards'],
  ['#ThanksGG', '#ThanksOpenPlayers'],
  ['GGCheers', 'OpenPlayers Cheers'],
  ['GGMasters', 'Masters'],
  ['Daily $100,000 Flipout', 'Daily Chip Flipout'],
  ['WSOP Express', 'Live Series'],
  ['WSOP EXPRESS', 'LIVE SERIES'],
  ['WSOP', 'Live Series'],
  ['GGMillion$', 'Millions'],
  ['PokerCraft', 'Hand History'],
  // DanGG was the platform name before OpenPlayers; its stored display names follow.
  ['DanGG', 'OpenPlayers'],
].map(Object.freeze));
const BRAND_RENAME_COLUMNS = Object.freeze([
  ['tables', 'name'], ['tournaments', 'name'], ['banners', 'title'], ['banners', 'subtitle'],
]);

/** Renames stored GGPoker display names to OpenPlayers ones; returns the number of changed rows. */
export function renameBrandNames() {
  let changed = 0;
  for (const [table, column] of BRAND_RENAME_COLUMNS) {
    const update = db.prepare(`UPDATE ${table} SET ${column} = replace(${column}, ?, ?) WHERE instr(${column}, ?) > 0`);
    for (const [from, to] of BRAND_RENAMES) changed += Number(update.run(from, to, from).changes);
  }
  const siteName = db.prepare(`UPDATE settings SET value = ? WHERE key = 'site_name' AND value IN (?, ?, ?)`)
    .run(JSON.stringify('OpenPlayers'), JSON.stringify('GGPoker'), JSON.stringify('GG Poker'), JSON.stringify('DanGG'));
  return changed + Number(siteName.changes);
}

function ensurePloVariants() {
  const ins = db.prepare(`INSERT OR IGNORE INTO tables
    (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,sort)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let sort = 900;
  for (const [game, label] of [['omaha5', 'PLO5'], ['omaha6', 'PLO6']]) {
    for (let i = 1; i <= 6; i++) {
      ins.run(`${game}-platinum-${i}`, `${label} Platinum ${String(i).padStart(2, '0')}`, game, 'Platinum',
        500, 1000, 0, 20000, 100000, 6, 'Normal', 0, sort++);
    }
  }
}

// Jackpot SNG tables (P0 slice S1b): only the observed 3-max play-money stakes. Ids are
// deterministic so each boot inserts only missing rows; level-1 blinds come from the
// verified ladder. Starting chips and time-bank cards are unobserved and not configured.
const SPIN_TABLES_PER_STAKE = 4;
const SPIN_SORT_BASE = 950;

export function ensureSpinTables() {
  const ins = db.prepare(`INSERT OR IGNORE INTO tables
    (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,sort)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const sb = spinSmallBlinds[0];
  let inserted = 0;
  SPIN_STAKES.forEach((stake, stakeIndex) => {
    for (let i = 1; i <= SPIN_TABLES_PER_STAKE; i++) {
      const res = ins.run(`spingold-${stake}-${i}`, `Jackpot SNG ${stake.toLocaleString('en-US')} ${String(i).padStart(2, '0')}`,
        'spingold', 'Spin', sb, sb * 2, 0, stake, stake, SPIN_SEATS, 'Fast', 0,
        SPIN_SORT_BASE + stakeIndex * 10 + i);
      inserted += Number(res.changes);
    }
  });
  // Unobserved rows (the old 15,000 3-max and 30,000 6-max seeds) are switched off, never deleted.
  const stakes = SPIN_STAKES.join(',');
  const disabled = db.prepare(`UPDATE tables SET enabled = 0
    WHERE game = 'spingold' AND enabled = 1
      AND NOT (seats = ${SPIN_SEATS} AND min_buyin = max_buyin AND min_buyin IN (${stakes}))`).run().changes;
  return { inserted, disabled: Number(disabled) };
}

// Fast Fold stake ladder (P0 slice R2, plan § 4). One pool = game + sb/bb; table ids are
// deterministic, so each boot inserts only the rows that are missing. The Hold'em 500/1000
// pool keeps the original `rush-platinum-N` tables created by seed().
export const RUSH_LADDER = Object.freeze([
  { game: 'rush', label: 'Fast Fold', category: 'Bronze', sb: 50, bb: 100, tables: 4 },
  { game: 'rush', label: 'Fast Fold', category: 'Silver', sb: 100, bb: 200, tables: 4 },
  { game: 'rush', label: 'Fast Fold', category: 'Gold', sb: 250, bb: 500, tables: 4 },
  { game: 'rush', label: 'Fast Fold', category: 'Platinum', sb: 500, bb: 1000, tables: 8, idPrefix: 'rush-platinum' },
  { game: 'rush', label: 'Fast Fold', category: 'Diamond', sb: 1000, bb: 2000, tables: 4 },
  { game: 'rushplo', label: 'Fast Fold PLO', category: 'Silver', sb: 100, bb: 200, tables: 4 },
  { game: 'rushplo', label: 'Fast Fold PLO', category: 'Platinum', sb: 500, bb: 1000, tables: 4 },
].map(Object.freeze));
const RUSH_MIN_BUYIN_BB = 20;
const RUSH_MAX_BUYIN_BB = 100;
const RUSH_SEATS = 6;
const RUSH_SORT_BASE = 1000;

/** Inserts the missing Rush ladder tables; returns how many rows were added (0 when complete). */
export function ensureRushLadder() {
  const ins = db.prepare(`INSERT OR IGNORE INTO tables
    (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,sort)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let inserted = 0;
  RUSH_LADDER.forEach((pool, poolIndex) => {
    const prefix = pool.idPrefix || `${pool.game}-${pool.sb}-${pool.bb}`;
    for (let i = 1; i <= pool.tables; i++) {
      const name = `${pool.label} ${pool.category} ${pool.sb}/${pool.bb} ${String(i).padStart(2, '0')}`;
      const res = ins.run(`${prefix}-${i}`, name, pool.game, pool.category, pool.sb, pool.bb, 0,
        pool.bb * RUSH_MIN_BUYIN_BB, pool.bb * RUSH_MAX_BUYIN_BB, RUSH_SEATS, 'Fast', 0,
        RUSH_SORT_BASE + poolIndex * 10 + i);
      inserted += Number(res.changes);
    }
  });
  return inserted;
}

function ensureSeries() {
  const tins = db.prepare(`INSERT INTO tournaments (id,name,buyin,fee,gtd,start_at,entrants,format) VALUES (?,?,?,?,?,?,?,?)`);
  for (const [id, name, buyin, fee, gtd, hours, fmt] of [
    ['flip-go', 'Quick Flip $20K', 2000, 200, 20000, 6, 'NLH'],
    ['wsop-express-2', 'Live Series $30K', 3000, 300, 30000, 10, 'NLH'],
  ]) {
    if (!db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(id)) {
      tins.run(id, name, buyin, fee, gtd * 100, new Date(Date.now() + hours * 3600_000).toISOString(), 0, fmt);
    }
  }
  for (const [id, name, buyin, hours] of [
    ['sat-sunday', '$1 Step to Sunday Major', 1000, 8],
    ['sat-mid', '$5 Step to Sunday Major', 5000, 6],
    ['sat-high', '$25 Step to Sunday Major', 25000, 4],
  ]) {
    if (!db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(id)) {
      tins.run(id, name, buyin, Math.round(buyin * 0.1), 0, new Date(Date.now() + hours * 3600_000).toISOString(), 0, 'NLH');
      db.prepare("UPDATE tournaments SET mode='SATELLITE', ticket='Sunday Major $250K' WHERE id=?").run(id);
    }
  }
  db.exec("UPDATE tournaments SET target_tournament_id='t9' WHERE id IN ('sat-sunday','sat-mid','sat-high') AND target_tournament_id IS NULL AND EXISTS(SELECT 1 FROM tournaments WHERE id='t9')");
  // Battle Royale tiers (reference 11): seeded once, then left alone.
  for (const [id, name, buyin, gtd, hours] of [
    ['mbr-1', 'Battle Royale $5K', 25, 5000, 1.5],
    ['mbr-2', 'Battle Royale $10K', 100, 10000, 3],
    ['mbr-3', 'Battle Royale $30K', 300, 30000, 5],
    ['mbr-4', 'Battle Royale $100K', 1000, 100000, 8],
    ['mbr-5', 'Battle Royale $250K', 2500, 250000, 12],
  ]) {
    if (!db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(id)) {
      tins.run(id, name, buyin, 0, gtd * 100, new Date(Date.now() + hours * 3600_000).toISOString(), 0, 'NLH');
    }
  }
  db.exec("UPDATE tournaments SET mode='MYSTERY', bounty=MAX(1, buyin/2), blind_speed=3 WHERE id LIKE 'mbr-%'");
  fixSeedFormats();
  db.exec("UPDATE tournaments SET mode='FLIP' WHERE name LIKE 'Quick Flip%' AND mode='STANDARD'");
  db.exec("UPDATE tournaments SET mode='BOUNTY', bounty=500 WHERE name LIKE 'Bounty Hunters%' AND mode='STANDARD'");
  db.exec("UPDATE tournaments SET mode='MYSTERY', bounty=1000 WHERE name LIKE 'Mystery Bounty%' AND mode='STANDARD'");
}

// Seeded tournaments whose name names a game are dealt in that game (older seeds stored them as NLH).
const SEED_FORMAT_FIXES = Object.freeze([['t6', 'Omaha Weekly%', 'PLO'], ['t7', 'Short Deck%', 'Short Deck']]);

/** Aligns the seeded game-named tournaments with their format while nobody can be seated in them yet. */
function fixSeedFormats() {
  const update = db.prepare("UPDATE tournaments SET format = ? WHERE id = ? AND name LIKE ? AND format != ? AND status = 'registering'");
  for (const [id, pattern, format] of SEED_FORMAT_FIXES) update.run(format, id, pattern, format);
}

function seed() {
  const insertUser = db.prepare(
    `INSERT INTO users (login, nick, password, email, avatar, balance, play_chips, tickets, gems, xp, vip_level, vip_points, is_admin)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const adminPassword = process.env.GGPOKER_ADMIN_PASSWORD || (process.env.NODE_ENV === 'production' ? '' : 'admin123');
  if (process.env.NODE_ENV === 'production' && String(adminPassword).length < 16) {
    throw new Error('Set GGPOKER_ADMIN_PASSWORD to at least 16 characters before first production start');
  }
  const seedDemo = process.env.GGPOKER_SEED_DEMO !== '0' && process.env.NODE_ENV !== 'production';
  if (seedDemo) insertUser.run('DansiDanutz', 'DansiDanutz', hashPassword('ggpoker'), 'dansi@example.com', '', 1000000, 5000, 50, 1240, 8200, 5, 18400, 0);
  insertUser.run('admin', 'Administrator', hashPassword(adminPassword), 'admin@ggpoker.local', '', 100000000, 1000000, 999, 99999, 999999, 10, 999999, 1);
  if (seedDemo) insertUser.run('guest', 'Guest', hashPassword('guest'), '', '', 500000, 0, 0, 0, 0, 1, 0, 0);

  const tables = [];
  const cats = [
    ['Diamond', 2000, 1000, 50000, 6],
    ['Platinum', 1000, 500, 20000, 6],
    ['Gold', 500, 200, 10000, 6],
    ['Silver', 200, 100, 4000, 6],
    ['Bronze', 100, 50, 2000, 6],
  ];
  let sort = 0;
  for (const [cat, bb, sb, buyin, seats] of cats) {
    for (let i = 1; i <= 12; i++) {
      tables.push({
        id: `nlh-${cat.toLowerCase()}-${String(i).padStart(2, '0')}`,
        name: `NLH ${cat} ${String(i).padStart(2, '0')}`,
        game: 'holdem', category: cat, sb, bb, ante: 0,
        min_buyin: bb * (cat === 'Diamond' ? 25 : 20), max_buyin: bb * 100, seats,
        featured: i === 1 && cat === 'Diamond' ? 1 : 0, sort: sort++,
      });
    }
  }
  for (let i = 1; i <= 8; i++) {
    tables.push({ id: `plo-platinum-${i}`, name: `PLO Platinum ${String(i).padStart(2, '0')}`, game: 'omaha', category: 'Platinum', sb: 500, bb: 1000, ante: 0, min_buyin: 20000, max_buyin: 100000, seats: 6, sort: sort++ });
  }
  for (let i = 1; i <= 6; i++) {
    tables.push({ id: `sd-gold-${i}`, name: `Short Deck Gold ${String(i).padStart(2, '0')}`, game: 'shortdeck', category: 'Gold', sb: 500, bb: 1000, ante: 100, min_buyin: 20000, max_buyin: 80000, seats: 6, sort: sort++ });
  }
  for (let i = 1; i <= 8; i++) {
    tables.push({ id: `rush-platinum-${i}`, name: `Fast Fold Platinum ${String(i).padStart(2, '0')}`, game: 'rush', category: 'Platinum', sb: 500, bb: 1000, ante: 0, min_buyin: 20000, max_buyin: 100000, seats: 6, speed: 'Fast', sort: sort++ });
  }
  for (let i = 1; i <= 8; i++) {
    tables.push({ id: `aof-gold-${i}`, name: `AoF Gold ${String(i).padStart(2, '0')}`, game: 'aof', category: 'Gold', sb: 500, bb: 1000, ante: 0, min_buyin: 20000, max_buyin: 40000, seats: 6, speed: 'Fast', sort: sort++ });
  }
  const ins = db.prepare(`INSERT INTO tables (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const t of tables) ins.run(t.id, t.name, t.game, t.category, t.sb, t.bb, t.ante, t.min_buyin, t.max_buyin, t.seats, t.speed || 'Normal', t.featured || 0, t.sort);

  const now = Date.now();
  const tourneys = [
    ['Daily Chip Flipout', 2500, 250, 100000, 0.5, 'NLH'],
    ['Live Series $50K', 5000, 500, 50000, 1.5, 'NLH'],
    ['Bounty Hunters $30K', 1500, 150, 30000, 2.5, 'NLH'],
    ['Masters $150K', 11000, 1000, 150000, 4, 'NLH'],
    ['Mystery Bounty $200K', 5250, 500, 200000, 6, 'NLH'],
    ['Omaha Weekly $25K', 3000, 300, 25000, 9, 'PLO'],
    ['Short Deck $10K', 1000, 100, 10000, 12, 'Short Deck'],
    ['Jackpot SNG Challenge', 1000, 0, 5000, 15, 'NLH'],
    ['Sunday Major $250K', 22000, 2000, 250000, 20, 'NLH'],
    ['Turbo $15K', 750, 75, 15000, 24, 'NLH'],
    ['Freeroll $2,000', 0, 0, 2000, 30, 'NLH'],
    ['After The Fold $40K', 2000, 200, 40000, 36, 'NLH'],
  ];
  const tins = db.prepare(`INSERT INTO tournaments (id,name,buyin,fee,gtd,start_at,entrants,format) VALUES (?,?,?,?,?,?,?,?)`);
  let ti = 0;
  for (const [name, buyin, fee, gtd, hours, format] of tourneys) {
    ti++;
    tins.run(`t${ti}`, name, buyin, fee, gtd * 100, new Date(now + hours * 3600_000).toISOString(), 0, format);
  }

  for (const [id, name, buyin, fee, gtd, hours, fmt] of [
    ['flip-go', 'Quick Flip $20K', 2000, 200, 20000, 6, 'NLH'],
    ['wsop-express-2', 'Live Series $30K', 3000, 300, 30000, 10, 'NLH'],
  ]) {
    if (!db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(id)) {
      tins.run(id, name, buyin, fee, gtd * 100, new Date(Date.now() + hours * 3600_000).toISOString(), 0, fmt);
    }
  }

  db.prepare(`INSERT INTO missions (id,title,description,goal,progress,reward,reward_kind,claimed,active,sort) VALUES
    ('daily-hands','Play 20 hands','Play any 20 hands in cash games',20,6,5000,'USD',0,1,1),
    ('daily-win','Win 3 pots','Win three pots in any Hold''em game',3,1,2500,'USD',0,1,2),
    ('daily-flop','See a flop 10 times','Reach the flop in 10 hands',10,4,1000,'PLAY',0,1,3),
    ('daily-tourney','Register a tournament','Join any tournament today',1,0,10,'TICKET',0,1,4),
    ('weekly-vip','Earn 500 VIP points','Play raked hands to earn points',500,120,50000,'USD',0,1,5)`).run();

  db.prepare(`INSERT INTO banners (slot,title,subtitle,image,link,sort) VALUES
    ('home','DAILY $100,000 FLIPOUT','#ThanksOpenPlayers · OpenPlayers Cheers','/assets/chrome/promo.png','/promotions',1),
    ('home','After The Fold','$40,000 Daily','/assets/chrome/tab_aof.png','/game/aof',2),
    ('tournaments','LIVE SERIES','Win your seat to the Main Event','/assets/chrome/promo.png','/tournaments',1),
    ('slots','GATES OF OLYMPUS','1000x max win','/assets/chrome/spin.png','/slots',1),
    ('casino','LIVE CASINO','Roulette · Blackjack · Baccarat','/assets/chrome/jackpot.png','/casino',1)`).run();

  const settings = {
    site_name: 'OpenPlayers',
    jackpot: 199026635,
    rake_percent: 5,
    rake_cap: 300,
    bot_speed_ms: 1100,
    default_balance: 500000,
    maintenance: false,
    welcome_bonus: 100000,
    sounds_enabled: true,
    animations_enabled: true,
  };
  const sins = db.prepare('INSERT INTO settings (key,value) VALUES (?,?)');
  for (const [k, v] of Object.entries(settings)) sins.run(k, JSON.stringify(v));
  db.prepare(`INSERT INTO audit_log (actor,action,detail) VALUES ('system','seed','database initialised')`).run();
}

init();
lowerOpenPlayerLimits(db);
migratePlayWallet(db);
ensureTicketTable(db);

if (RESTORE_RESULT.applied) {
  db.prepare(`INSERT INTO audit_log (actor,action,detail) VALUES ('system','restore_applied',?)`)
    .run(RESTORE_RESULT.backupName ? `previous database kept as ${RESTORE_RESULT.backupName}` : 'no previous database');
}

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, JSON.stringify(value));
}

function walletWrite(fn) { return writeTogether(db, fn); }

function recordWalletEntry(userId, kind, amount, memo, currency = 'USD', opts = {}) {
  const { sessionId = null, reference = null, onDuplicate = 'throw', tournamentId = null } = opts;
  const scale = currency === 'PLAY' ? 100 : 1;
  const col = currency === 'TICKET' ? 'tickets' : currency === 'GEM' ? 'gems' : 'balance';
  const delta = amount * scale;
  if (!Number.isSafeInteger(delta)) throw new Error('Invalid wallet amount');
  const row = db.prepare(`SELECT ${col} v FROM users WHERE id = ?`).get(userId);
  if (!row) throw new Error('user not found');
  if (opts.requiredFunds != null && row.v < opts.requiredFunds * scale) {
    throw Object.assign(new Error(currency === 'GEM' ? 'Not enough gems' : 'Insufficient balance'), { status: 400 });
  }
  if (reference) {
    const predicted = row.v + delta;
    if (!Number.isSafeInteger(predicted) || (currency === 'PLAY' && predicted < 0)) throw Object.assign(new Error('Insufficient Play Money'), {status:400});
    const sql = onDuplicate === 'skip'
      ? `INSERT INTO transactions (user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,strftime('%Y-%m-%d %H:%M:%f','now')) ON CONFLICT(user_id,reference) DO NOTHING`
       : `INSERT INTO transactions (user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,strftime('%Y-%m-%d %H:%M:%f','now'))`;
    const info = db.prepare(sql).run(userId, kind, currency, amount, predicted / scale, memo || '', sessionId, reference, tournamentId);
    if (info.changes === 0) {
      return { applied: false, balance: row.v / scale };
    }
    db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(predicted, userId);
    return { applied: true, balance: predicted / scale };
  }
  if (!Number.isSafeInteger(row.v + delta) || (currency === 'PLAY' && row.v + delta < 0)) throw Object.assign(new Error('Insufficient Play Money'), {status:400});
  db.prepare(`UPDATE users SET ${col} = ${col} + ? WHERE id = ?`).run(delta, userId);
  const after = db.prepare(`SELECT ${col} v FROM users WHERE id = ?`).get(userId).v;
  db.prepare("INSERT INTO transactions (user_id,kind,currency,amount,balance_after,memo,session_id,tournament_id,created_at) VALUES (?,?,?,?,?,?,?,?,strftime('%Y-%m-%d %H:%M:%f','now'))")
    .run(userId, kind, currency, amount, after / scale, memo || '', sessionId, tournamentId);
  return { applied: true, balance: after / scale };
}

export function buyInsuredSpinSeat(userId, stake, sessionId, name, cfg = null) {
  const product = cfg == null ? null : publicSpinProduct(cfg);
  if (product ? product.entryRaw !== stake : ![5000,10000].includes(stake)) throw Error('Invalid insured Spin stake');
  return walletWrite(() => {
    recordWalletEntry(userId,'buyin',-stake,name,'USD',{sessionId,reference:'in:'+sessionId+':1',requiredFunds:2*stake});
    return recordWalletEntry(userId,'insurance_premium',-stake,name,'USD',{sessionId,reference:'insurance:'+sessionId});
  });
}

/** Raw wallet entry recorded for one live Spin session; table-chip stacks are not receipts. */
export function spinEntryAmount(userId, sessionId) {
  const row = db.prepare("SELECT amount FROM transactions WHERE user_id=? AND session_id=? AND kind='buyin' AND reference=?")
    .get(userId, sessionId, `in:${sessionId}:1`);
  const amount = row ? -Number(row.amount) : 0;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Missing Spin entry receipt');
  return amount;
}

export function addTransactionEx(...args) {
  return walletWrite(() => recordWalletEntry(...args));
}

export function settleWager(userId, kind, stake, payout, memo, opts = {}) {
  if (!Number.isSafeInteger(stake) || stake <= 0 || !Number.isSafeInteger(payout) || payout < 0) throw new Error('Invalid wager');
  return addTransactionEx(userId, kind, payout - stake, memo, 'USD', { ...opts, requiredFunds: stake }).balance;
}

/** Settles one spin and records its stake and payout in the same write. */
export function settleRouletteSpin(userId, { number, stake, payout }) {
  return walletWrite(() => {
    const balance = settleWager(userId, 'roulette', stake, payout, `Roulette ${number}`);
    return { balance, spin: recordRouletteSpin(db, userId, { number, stake, payout }) };
  });
}

export { usesFormatPlayWallet };
export function settleGoDeal(event,offer) {
  return walletWrite(()=>{
    const prior=db.prepare('SELECT receipt FROM go_deals WHERE event=?').get(event);
    if(prior){if(prior.receipt!==JSON.stringify(offer))throw Error('Different deal already settled');return;}
    db.prepare('INSERT INTO go_deals(event,receipt) VALUES(?,?)').run(event,JSON.stringify(offer));
    for(const {id,amount} of offer.awards)
      recordWalletEntry(id,'tourney_deal',amount,'Flip & Go final-table deal','PLAY',{tournamentId:event,reference:'go-deal:'+event+':'+id});
  });
}
export function payBattleEnvelope(event,handId,busted,shares,amounts,pick){
  return walletWrite(()=>{
    db.exec('CREATE TABLE IF NOT EXISTS battle_envelopes(event TEXT NOT NULL,busted INTEGER NOT NULL,hand TEXT NOT NULL,draw INTEGER NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(event,busted),UNIQUE(event,draw))');
    if(db.prepare('SELECT 1 FROM battle_envelopes WHERE event=? AND busted=?').get(event,busted))return;
    const used=db.prepare('SELECT draw FROM battle_envelopes WHERE event=?').all(event);
    const left=amounts.map((_,i)=>i).filter(i=>!used.some(v=>v.draw===i));
    if(!left.length||!shares.length)throw Error('Invalid final-table bounty claim');
    const draw=left[pick(left.length)],amount=amounts[draw];
    db.prepare('INSERT INTO battle_envelopes VALUES(?,?,?,?,?)').run(event,busted,handId,draw,amount);
    shares.forEach((p,i)=>recordWalletEntry(p.winnerId,'mystery_bounty',Math.floor(amount/shares.length)+Number(i<amount%shares.length),'Final-table knockout','PLAY',{tournamentId:event,reference:'mbr:'+event+':'+busted}));
  });
}
// Sponsored scheduler bots: pass true as the 4th argument (private) or the 5th (public call shape).
export function registerTournamentEntry(userId, t, entryId, afterEntryOrSponsor=false, sponsorBotArg=false) {
  const sponsorBot=afterEntryOrSponsor===true||sponsorBotArg===true;
  const afterEntry=typeof afterEntryOrSponsor==='function'?afterEntryOrSponsor:undefined;
  const total = t.buyin + t.fee;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid tournament entry price');
  walletWrite(() => {
    if(sponsorBot){
      const houseEvent=houseBotTarget(t)>0;
      if((!usesFormatPlayWallet(t)&&!houseEvent)||!db.prepare('SELECT 1 FROM play_rotation_bots WHERE user_id=?').get(userId))throw Error('Not a scheduled Play Money bot');
      const balance=db.prepare('SELECT balance FROM users WHERE id=?').get(userId).balance;
      const missing=Math.ceil(total-(houseEvent?balance:balance/100));
      // A house event repeats daily under one ID, so each entry has a grant reference of its own.
      if(missing>0)recordWalletEntry(userId,'bot_entry_grant',missing,t.name,houseEvent?'USD':'PLAY',
        {tournamentId:t.id,reference:'bot-grant:'+t.id+(houseEvent?':'+entryId:'')});
    }
    db.prepare('INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,?)').run(t.id,userId,entryId);
    // Awards may arrive after seat cleanup has removed the registration.
    db.prepare('INSERT INTO tourney_award_entries(tournament_id,user_id,entry_id) VALUES(?,?,?) ON CONFLICT(tournament_id,user_id) DO UPDATE SET entry_count=CASE WHEN entry_id IS NULL THEN 1 ELSE entry_count+1 END, entry_id=excluded.entry_id').run(t.id,userId,entryId);
    // A matching typed ticket pays the entry; otherwise the wallet does.
    const ticket = !sponsorBot && !carriesBounty(t) && redeemTicketForEntry(db, { userId, tournament: t, entryId });
    if (!ticket) recordWalletEntry(userId, 'tourney_buyin', -total, `Registration ${t.name}`, usesFormatPlayWallet(t)?'PLAY':'USD', {
      sessionId: entryId, tournamentId: t.id, reference: 'entry:' + entryId, requiredFunds: total,
    });
    db.prepare('UPDATE tournaments SET entrants=entrants+1 WHERE id=?').run(t.id);
    afterEntry?.(ticket);
  });
}

// Commit the receipt, prize pool and recovered stack in the same SQLite transaction.
export function buyTournamentReload(userId, t, kind, key, offer, apply) {
  if (!Number.isSafeInteger(offer.price) || offer.price < 0 || !Number.isSafeInteger(offer.chips) || offer.chips <= 0)
    throw new Error('Invalid tournament reload');
  return walletWrite(() => {
    const reference = JSON.stringify(['tournament', t.id, kind, key]);
    const applied = recordWalletEntry(userId, 'tourney_' + kind, -offer.price, t.name, usesFormatPlayWallet(t)?'PLAY':'USD',
      { tournamentId:t.id, reference, requiredFunds:offer.price, onDuplicate:'skip' }).applied;
    if (applied) {
      db.prepare('UPDATE tournaments SET reload_pool=reload_pool+? WHERE id=?').run(offer.price,t.id);
      apply();
    }
    return applied;
  });
}

export const carriesBounty = t => Number(t.bounty) > 0 || !!t.bounty_variant || ['BOUNTY', 'MYSTERY'].includes(String(t.mode || '').toUpperCase());

function dropRegistration(userId, t, entryId) {
  db.prepare('UPDATE tourney_award_entries SET entry_id=NULL WHERE tournament_id=? AND user_id=? AND entry_id=?').run(t.id,userId,entryId);
  db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(t.id,userId);
  db.prepare('UPDATE tournaments SET entrants=MAX(0,entrants-1) WHERE id=?').run(t.id);
}

export function refundTournamentEntry(userId, t, opts = {}) {
  walletWrite(() => {
    const reg = db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(t.id,userId);
    // A ticket entry is withdrawn by giving the ticket back, never money.
    if (reg?.entry_id && restoreTicketForEntry(db, { userId, entryId: reg.entry_id })) return dropRegistration(userId, t, reg.entry_id);
    const receipt = db.prepare(`SELECT x.amount,x.currency,r.entry_id FROM tourney_regs r JOIN transactions x
      ON x.user_id=r.user_id AND x.tournament_id=r.tournament_id AND x.reference='entry:' || r.entry_id
      WHERE r.tournament_id=? AND r.user_id=? AND x.kind='tourney_buyin' AND x.currency=? AND x.amount<=0`).get(t.id,userId,usesFormatPlayWallet(t)?'PLAY':'USD');
    if (!receipt) throw Object.assign(new Error('Entry receipt unavailable; contact support for reconciliation.'), { status: 409 });
    // The bounty part leaves the bounty reserve in the same transaction, or not at all.
    opts.bounty?.(userId);
    recordWalletEntry(userId, 'tourney_refund', -receipt.amount, opts.memo || `Unregistration ${t.name}`, receipt.currency, {
      sessionId: receipt.entry_id, tournamentId: t.id, reference: 'withdraw:' + receipt.entry_id,
    });
    dropRegistration(userId, t, receipt.entry_id);
  });
}

// Include free and ticket entries: they still mark a run boundary for paid reloads.
function currentBullets(userId, tournamentId, count, currency = 'USD') {
  return db.prepare(`SELECT id, CASE WHEN currency='TICKET' THEN 0 ELSE amount END amount, session_id entry_id
    FROM transactions WHERE user_id=? AND tournament_id=?
    AND ((kind='tourney_buyin' AND currency=? AND amount<=0 AND reference LIKE 'entry:%')
      OR (kind='ticket_redeem' AND currency='TICKET' AND reference LIKE 'ticket:redeem:%'))
    ORDER BY id DESC LIMIT ?`)
    .all(userId, tournamentId, currency, Math.max(1, count));
}

// Gives back, once, the ticket behind every ticket-funded bullet of the run (re-entries
// included) for each player who has not cashed. A cashed player keeps the prize instead.
function restoreRunTickets(due) {
  let restored = 0;
  for (const { userId, bullets, settled } of due) {
    if (settled) continue;
    for (const b of bullets) if (restoreTicketForEntry(db, { userId, entryId: b.entry_id })) restored += 1;
  }
  return restored;
}

export function reloadsUsed(tid, uid, kind) {
  const slot = db.prepare('SELECT entry_count FROM tourney_award_entries WHERE tournament_id=? AND user_id=? AND entry_id IS NOT NULL').get(tid, uid);
  const t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(tid);
  const first = slot && currentBullets(uid, tid, slot.entry_count,t&&usesFormatPlayWallet(t)?'PLAY':'USD').at(-1);
  return first ? db.prepare('SELECT COUNT(*) n FROM transactions WHERE tournament_id=? AND user_id=? AND kind=? AND id>=?')
    .get(tid, uid, 'tourney_' + kind, first.id).n : 0;
}

/**
 * Cancel a tournament's money. Every player of the current run (registered, or
 * holding an award slot) who has not cashed gets back, once, each bullet they paid
 * this run (re-entries included) and every rebuy and add-on they bought. A player
 * who already cashed keeps the prize instead. The run is the player's last
 * entry_count buy-ins, so spending from an earlier run of a reused tournament id
 * is never refunded again. Bullets refund under withdraw:<entry> (the same as
 * unregistering) and reloads under refund:<reference>, so a repeat call pays
 * nothing. The reload pool is emptied. Returns the number of refunds written.
 */
// opts.bounty(users) -> Map(user -> {stake, share}) nets a bounty event's refund: the bounty
// stake inside the buy-in is replaced by what the bounty ledger still owes that entrant.
export function refundTournamentEntries(t, memo = `Cancelled ${t.name}`, opts = {}) {
  const currency=usesFormatPlayWallet(t)?'PLAY':'USD';
  const flip=t.ruleset==='play_flip_go'&&!t.chip_economy;
  return walletWrite(() => {
    const players = db.prepare(`SELECT user_id, MAX(entry_count) entry_count FROM (
        SELECT user_id, 1 entry_count FROM tourney_regs WHERE tournament_id=? AND entry_id IS NOT NULL
        UNION ALL SELECT user_id, entry_count FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL)
      GROUP BY user_id`).all(t.id, t.id);
    // A satellite seat already won is a prize paid, like a cash finish: a seat in a bound target,
    // or its value. A ticket from a satellite with no bound target buys nothing, so its winner
    // still gets the entry back.
    const cashed = db.prepare(`SELECT 1 FROM transactions x WHERE x.user_id=? AND x.tournament_id=? AND x.id>=? AND x.amount>0
      AND (x.kind IN ('tourney_payout','tourney_win','tourney_deal','satellite_seat_value')
        OR (x.kind='satellite_win' AND EXISTS (SELECT 1 FROM tournaments s WHERE s.id=x.tournament_id
          AND COALESCE(s.target_tournament_id,'')<>'' AND s.target_tournament_id NOT LIKE 'target_stack:%')))`);
    const reloadsOf = db.prepare(`SELECT amount, reference FROM transactions WHERE user_id=? AND tournament_id=? AND id>=?
      AND kind IN ('tourney_rebuy','tourney_addon') AND currency=? AND amount<0`);
    const refund = (userId, amount, reference, sessionId = null) => recordWalletEntry(userId, 'tourney_refund', -amount, memo, currency,
      { sessionId, tournamentId: t.id, reference, onDuplicate: 'skip' }).applied ? 1 : 0;
    const due = [];
    for (const { user_id: userId, entry_count: count } of players) {
      const bullets = flip ? db.prepare(`SELECT x.id,x.amount,x.session_id entry_id FROM flip_play_entries f
        JOIN transactions x ON x.user_id=f.user_id AND x.tournament_id=f.tournament_id AND x.reference='entry:'||f.id
        WHERE f.user_id=? AND f.tournament_id=? AND f.status IN ('paid','consumed')
          AND x.kind='tourney_buyin' AND x.currency='PLAY' AND x.amount=-f.amount ORDER BY x.id DESC`).all(userId,t.id)
        : currentBullets(userId, t.id, count,currency);
      if (!bullets.length) continue;
      const runStart = bullets[bullets.length - 1].id;
      // A positive ICM share settles all regular entry/reload refunds for this run.
      due.push({userId, bullets, runStart, settled: !!cashed.get(userId, t.id, runStart)});
    }
    const bounty = due.length && opts.bounty ? opts.bounty(due.map(p => p.userId)) : new Map();
    let refunded = 0;
    for (const { userId, bullets, runStart, settled } of due) {
      const owed = bounty.get(userId);
      if (settled) {
        // A prize or deal settles regular entries, but not the independent bounty reserve.
        if (owed?.share) refunded += refund(userId, -owed.share, 'bounty-refund:' + bullets[0].entry_id);
        continue;
      }
      let stake = owed?.stake || 0, share = owed?.share || 0;
      for (const b of bullets) if (b.amount < 0) {
        const net = Math.min(stake, -b.amount);
        refunded += refund(userId, b.amount + net - share, 'withdraw:' + b.entry_id, b.entry_id);
        if(flip)db.prepare("UPDATE flip_play_entries SET status='refunded' WHERE id=?").run(b.entry_id);
        stake -= net; share = 0;
      }
      for (const r of reloadsOf.all(userId, t.id, runStart,currency)) refunded += refund(userId, r.amount, 'refund:' + r.reference);
    }
    // A satellite seat is refunded its value, as a paid entry gets its buy-in; its seat ticket is
    // then settled, so the restore below gives back only tickets that were not paid out.
    refunded += refundSatelliteSeats(db, t.id, paySatelliteSeat);
    refunded += restoreRunTickets(due);
    db.prepare('UPDATE tourney_award_entries SET entry_id=NULL WHERE tournament_id=?').run(t.id);
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=?').run(t.id);
    db.prepare('UPDATE tournaments SET entrants=0, reload_pool=0 WHERE id=?').run(t.id);
    return refunded;
  });
}

/**
 * Refund every open entry of an event that did not reach its minimum field, in one wallet
 * write. `close` runs first in the same transaction and returns true only when it moved
 * the event out of registration, so a racing or repeated call refunds nothing. Each refund
 * is a 'tourney_refund' wallet entry keyed 'withdraw:<entry>'; a registration without a
 * buy-in receipt is removed. A satellite seat is refunded its value (and its seat ticket settled)
 * first; any other ticket entry then gets its ticket back. Returns the entries refunded.
 */
export function refundUnderfilledTournament(t, close) {
  const currency=usesFormatPlayWallet(t)?'PLAY':'USD';
  return walletWrite(() => {
    if (!close()) return 0;
    const regs = db.prepare(`SELECT r.user_id,r.entry_id,x.amount FROM tourney_regs r LEFT JOIN transactions x
      ON x.user_id=r.user_id AND x.tournament_id=r.tournament_id AND x.reference='entry:' || r.entry_id
      AND x.kind='tourney_buyin' AND x.currency=? AND x.amount<=0
      WHERE r.tournament_id=?`).all(currency,t.id);
    let refunded = refundSatelliteSeats(db, t.id, paySatelliteSeat);
    for (const reg of regs) {
      if (reg.amount != null) {
        recordWalletEntry(reg.user_id, 'tourney_refund', -reg.amount, `Cancelled ${t.name}: minimum field not reached`, currency, {
          sessionId: reg.entry_id, tournamentId: t.id, reference: 'withdraw:' + reg.entry_id, onDuplicate: 'skip',
        });
        db.prepare('UPDATE tourney_award_entries SET entry_id=NULL WHERE tournament_id=? AND user_id=? AND entry_id=?').run(t.id, reg.user_id, reg.entry_id);
        refunded += 1;
      } else if (restoreTicketForEntry(db, { userId: reg.user_id, entryId: reg.entry_id })) {
        db.prepare('UPDATE tourney_award_entries SET entry_id=NULL WHERE tournament_id=? AND user_id=? AND entry_id=?').run(t.id, reg.user_id, reg.entry_id);
        refunded += 1;
      }
      db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(t.id, reg.user_id);
      db.prepare('UPDATE tournaments SET entrants=MAX(0,entrants-1) WHERE id=?').run(t.id);
    }
    return refunded;
  });
}

function tournamentAwardSession(userId, tournamentId) {
  if (tournamentId) {
    const current = db.prepare('SELECT entry_id FROM tourney_award_entries WHERE tournament_id=? AND user_id=?').get(tournamentId,userId);
    if (current && !current.entry_id) throw new Error('Tournament entry was refunded; reconcile prize.');
    if (current) return current.entry_id;
  }
  const entries = tournamentId ? db.prepare(`SELECT e.session_id FROM transactions e
    WHERE e.user_id=? AND e.tournament_id=? AND e.kind='tourney_buyin' AND e.currency='USD'
    AND e.reference='entry:' || e.session_id AND NOT EXISTS (SELECT 1 FROM transactions r
      WHERE r.user_id=e.user_id AND r.reference='withdraw:' || e.session_id)
    ORDER BY e.id DESC LIMIT 2`).all(userId,tournamentId) : [];
  if (entries.length > 1) throw new Error('Ambiguous tournament entry; reconcile prize.');
  return entries[0]?.session_id;
}

/**
 * A satellite winner had already paid for the target themselves: give that entry back so the
 * ticket can take the seat. Bounty events are left alone, because the bounty part of the entry
 * sits in the bounty reserve and is released by the tournament, not here. False: nothing was
 * refunded and the earlier entry stands.
 */
function refundEntryReplacedByTicket(userId, target) {
  if (carriesBounty(target)) return false;
  try {
    refundTournamentEntry(userId, target);
  } catch (error) {
    if (error?.status === 409) return false; // no entry receipt to refund (a free or legacy entry)
    throw error;
  }
  // The paid entry is gone, and with it what it had earned: early-bird status would otherwise
  // let bubble protection pay back a buy-in that has just been refunded.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tournament_reentries'").get()) {
    db.prepare('DELETE FROM tournament_reentries WHERE tournament_id=? AND user_id=?').run(target.id, userId);
  }
  return true;
}

/** What names one run of an event in its award keys. See award_run. */
export const awardRunStamp = (event) => event.award_run ? `${event.start_at}#${event.award_run}` : `${event.start_at}`;

function isRotationSlot(tournamentId) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='play_rotation_slots'").get()
    && !!db.prepare('SELECT 1 FROM play_rotation_slots WHERE id=?').get(tournamentId);
}

export function satelliteRunKey(source) {
  const repeats = source && (source.payout_curve === 'gg' || (source.owner_id == null && !isRotationSlot(source.id))) && source.start_at;
  return repeats ? ':' + awardRunStamp(source) : '';
}

export function awardSatelliteTicket(userId, tournamentId, memo) {
  return walletWrite(() => {
    const sessionId = tournamentAwardSession(userId, tournamentId);
    if (sessionId) {
      const reference = 'prize:' + sessionId;
      const prior = db.prepare('SELECT kind,amount FROM transactions WHERE user_id=? AND reference=?').get(userId, reference);
      if (prior && (prior.kind !== 'tourney_win' || prior.amount !== 0)) throw new Error('Conflicting tournament award; reconcile prize.');
      recordWalletEntry(userId, 'tourney_win', 0, memo, 'USD', { sessionId, tournamentId, reference, onDuplicate: 'skip' });
    }
    // A house satellite repeats daily under one ID. Its ticket, redemption and target entry are
    // keyed to the run, or a player who wins it again on another day would be skipped as a
    // duplicate. An organizer's satellite and a rotation slot run once under their ID and keep
    // their original references.
    const source = tournamentId ? db.prepare('SELECT * FROM tournaments WHERE id=?').get(tournamentId) : null;
    const base = 'satellite:ticket:' + tournamentId;
    // The same entry awarded again keeps its first reference, also one written before runs were named.
    const given = sessionId && db.prepare(`SELECT reference FROM transactions WHERE user_id=? AND tournament_id=?
      AND kind='satellite_win' AND session_id=?`).get(userId, tournamentId, sessionId)?.reference;
    const runKey = given?.startsWith(base) ? given.slice(base.length) : satelliteRunKey(source);
    const award = recordWalletEntry(userId, 'satellite_win', 1, memo, 'TICKET', {
      sessionId, tournamentId, reference: tournamentId ? base + runKey : null, onDuplicate: 'skip',
    });
    const target = registerSatelliteTarget(db, {
      userId, sourceTournamentId: tournamentId, runKey, transactionOwned: true,
      refundPriorEntry: (targetEvent) => refundEntryReplacedByTicket(userId, targetEvent),
    });
    return { ...award, target };
  });
}

/**
 * Credit a satellite seat's value in the wallet its events use, once per reference. A refund
 * of a cancelled target is a 'tourney_refund'; a seat that could not be placed is paid out as
 * 'satellite_seat_value'. Returns whether it was written now.
 */
function paySatelliteSeat(userId, amount, reference, memo, tournamentId) {
  const event = db.prepare('SELECT * FROM tournaments WHERE id=?').get(tournamentId);
  const currency = !event || usesFormatPlayWallet(event) ? 'PLAY' : 'USD';
  const kind = reference.startsWith('withdraw:') ? 'tourney_refund' : 'satellite_seat_value';
  return recordWalletEntry(userId, kind, amount, memo, currency, { tournamentId, reference, onDuplicate: 'skip' }).applied;
}

/**
 * Seat satellite winners whose target was full or unavailable when they won, then pay out at
 * their value the seats that can no longer be placed (target gone, started, or already held).
 */
export function retrySatelliteSeats() {
  return walletWrite(() => [
    ...retryStuckSatelliteSeats(db, {
      transactionOwned: true,
      refundPriorEntryFor: (userId) => (targetEvent) => refundEntryReplacedByTicket(userId, targetEvent),
    }),
    ...convertSpareHouseSeats(db),
    ...cashOutStrandedSatelliteSeats(db, paySatelliteSeat).map((seat) => ({ ...seat, status: 'paid_out' })),
  ]);
}

export function forfeitTournamentEntry(userId, tournamentId, memo) {
  if (!tournamentId) return false;
  return walletWrite(() => {
    const sessionId = tournamentAwardSession(userId, tournamentId);
    if (!sessionId) return false;
    const reference = 'prize:' + sessionId;
    const existing = db.prepare('SELECT 1 FROM transactions WHERE user_id=? AND reference IN (?,?)')
      .get(userId, reference, 'withdraw:' + sessionId);
    if (existing) return false;
    recordWalletEntry(userId, 'tourney_payout', 0, memo, 'USD', {
      tournamentId, sessionId, reference, onDuplicate: 'skip',
    });
    return true;
  });
}

export function recordTournamentPrize(userId, tournamentId, kind, amount, memo, awardReference = null) {
  return walletWrite(() => {
    const sessionId = tournamentAwardSession(userId, tournamentId);
    if (!sessionId && amount === 0) return;
    let reference = awardReference ?? (sessionId ? 'prize:' + sessionId : null);
    // A Final Phase qualifier has no entry in the final, so there is no session to key the prize
    // on, and without a reference nothing stopped the same finish being credited again after a
    // restart. A player finishes once per run: the event, its run and the player are the key.
    if (!reference && tournamentId && (kind === 'tourney_payout' || kind === 'tourney_win')) {
      const event = db.prepare('SELECT start_at,award_run FROM tournaments WHERE id=?').get(tournamentId);
      const run = event?.start_at ? awardRunStamp(event) : '';
      reference = `prize:run:${tournamentId}:${run}:${userId}`;
    }
    if (reference) {
      const prior = db.prepare('SELECT kind,amount FROM transactions WHERE user_id=? AND reference=?').get(userId,reference);
      if (prior) {
        if (prior.amount !== amount || prior.kind !== kind) throw new Error('Conflicting tournament award; reconcile prize.');
        return false;
      }
    }
    const receipt=sessionId && db.prepare("SELECT currency FROM transactions WHERE user_id=? AND reference=? AND kind='tourney_buyin'").get(userId,'entry:'+sessionId);
    // No buy-in receipt (a Final Phase qualifier): pay in the unit the event itself uses.
    const prizeEvent = !receipt && tournamentId ? db.prepare('SELECT * FROM tournaments WHERE id=?').get(tournamentId) : null;
    if (prizeEvent?.ruleset === 'play_holdem_pko') throw Error('Missing PKO entry receipt; reconcile before paying.');
    const fallbackCurrency = prizeEvent && usesFormatPlayWallet(prizeEvent) ? 'PLAY' : 'USD';
    recordWalletEntry(userId, kind, amount, memo, receipt?.currency||fallbackCurrency, { tournamentId, sessionId, reference });
    return true;
  });
}

export function buyOceanItem(userId, item) {
  const memo = `Ocean store: ${item.name}`;
  walletWrite(() => {
    recordWalletEntry(userId, 'ocean_spend', -item.cost, memo, 'GEM', { requiredFunds: item.cost });
    recordWalletEntry(userId, 'ocean', item.amount, memo, item.kind);
  });
}

/**
 * Buy a trophy with Play Money above `ceiling`: the debit, the trophy and its points land together,
 * and the balance check runs inside the same write so two quick buys cannot dip below the ceiling.
 */
export function buyTrophy(userId, trophy, ceiling) {
  return walletWrite(() => {
    const { balance } = recordWalletEntry(userId, 'trophy', -trophy.cost, `Trophy: ${trophy.name}`, 'USD', { requiredFunds: ceiling + trophy.cost });
    db.prepare('INSERT INTO trophies (user_id,kind,cost,points) VALUES (?,?,?,?)').run(userId, trophy.id, trophy.cost, trophy.points);
    db.prepare('UPDATE users SET trophy_points = trophy_points + ? WHERE id = ?').run(trophy.points, userId);
    return { balance, trophyPoints: db.prepare('SELECT trophy_points v FROM users WHERE id = ?').get(userId).v };
  });
}

/**
 * Forge `target` from its recipe: the ingredient trophies (oldest first) are removed and the new one
 * added in one write, and the leaderboard points move with them. Throws 400 when a trophy is missing.
 */
export function forgeTrophy(userId, target, recipe) {
  return walletWrite(() => {
    let spent = 0;
    for (const { kind, count } of recipe) {
      const rows = db.prepare('SELECT id, points FROM trophies WHERE user_id = ? AND kind = ? ORDER BY id LIMIT ?').all(userId, kind, count);
      if (rows.length < count) throw Object.assign(new Error('Missing trophies for this forge'), { status: 400 });
      for (const row of rows) { db.prepare('DELETE FROM trophies WHERE id = ?').run(row.id); spent += row.points; }
    }
    db.prepare('INSERT INTO trophies (user_id,kind,cost,points) VALUES (?,?,0,?)').run(userId, target.id, target.points);
    db.prepare('UPDATE users SET trophy_points = trophy_points - ? + ? WHERE id = ?').run(spent, target.points, userId);
    return db.prepare('SELECT trophy_points v FROM users WHERE id = ?').get(userId).v;
  });
}

export function trophyCase(userId) {
  return db.prepare('SELECT kind, COUNT(*) AS count FROM trophies WHERE user_id = ? GROUP BY kind').all(userId)
    .map((r) => ({ kind: r.kind, count: Number(r.count) }));
}

export function addTransaction(userId, kind, amount, memo, currency = 'USD', opts = {}) {
  return addTransactionEx(userId, kind, amount, memo, currency, opts).balance;
}

export function openSessions() {
  return db.prepare(`SELECT user_id, session_id,
      CASE WHEN insurance_cost > 0 AND insurance_credit >= 2 * insurance_cost THEN 0
        ELSE table_chips + CASE WHEN insurance_settled = 0 THEN MAX(0, insurance_cost - insurance_credit) ELSE 0 END
      END AS chips_in
    FROM (SELECT t.user_id, t.session_id,
      -SUM(CASE WHEN t.kind IN ('buyin','rebuy','chips_refund','remove_chips') THEN t.amount ELSE 0 END) AS table_chips,
      -SUM(CASE WHEN t.kind = 'insurance_premium' THEN t.amount ELSE 0 END) AS insurance_cost,
      SUM(CASE WHEN t.kind = 'insurance_refund' THEN t.amount ELSE 0 END) AS insurance_credit,
      SUM(CASE WHEN t.kind = 'insurance_settled' THEN 1 ELSE 0 END) AS insurance_settled,
      SUM(CASE WHEN t.reference LIKE 'out:%' OR t.reference LIKE 'refund:%' THEN 1 ELSE 0 END) AS closed
    FROM transactions t
    WHERE t.session_id IS NOT NULL
    GROUP BY t.user_id, t.session_id)
    WHERE closed = 0 AND CASE WHEN insurance_cost > 0 AND insurance_credit >= 2 * insurance_cost THEN 0
      ELSE table_chips + CASE WHEN insurance_settled = 0 THEN MAX(0, insurance_cost - insurance_credit) ELSE 0 END
    END > 0`).all();
}

export function refundOpenSessions(options = {}) {
  const refund = options.refund || addTransactionEx;
  let refunded = 0;
  for (const s of openSessions()) {
    try {
      const tableId = String(s.session_id).split(':')[0] || 'table';
      const award = refund(s.user_id, 'buyin_refund', s.chips_in, `Crash refund ${tableId}`, 'USD', {
        sessionId: s.session_id, reference: `refund:${s.session_id}`, onDuplicate: 'skip',
      });
      if (award.applied) refunded++;
    } catch (e) {
      console.error('refund session failed', s.session_id, e && e.message);
    }
  }
  return refunded;
}

export function getClaim(userId, kind, periodKey) {
  return db.prepare('SELECT * FROM player_claims WHERE user_id = ? AND kind = ? AND period_key = ?').get(userId, kind, periodKey);
}

export function claimReward(userId, kind, periodKey, amount, currency = 'USD', memo = '') {
  db.prepare(`INSERT INTO player_claims (user_id, kind, period_key, progress, claimed, amount)
    VALUES (?,?,?,0,0,0) ON CONFLICT(user_id, kind, period_key) DO NOTHING`).run(userId, kind, periodKey);
  const row = getClaim(userId, kind, periodKey);
  if (row.claimed) return { claimed: false, amount: row.amount };
  const reference = `claim:${kind}:${periodKey}`;
  const award = addTransactionEx(userId, kind, amount, memo || `${kind} reward`, currency, {
    reference, onDuplicate: 'skip',
  });
  let paid = amount;
  if (!award.applied) {
    const prior = db.prepare('SELECT amount FROM transactions WHERE user_id = ? AND reference = ?').get(userId, reference);
    if (prior) paid = prior.amount;
  }
  db.prepare(`UPDATE player_claims SET claimed = 1, amount = ?, updated_at = datetime('now')
    WHERE user_id = ? AND kind = ? AND period_key = ?`).run(paid, userId, kind, periodKey);
  return { claimed: true, amount: paid, balance: award.balance, reapplied: !award.applied };
}

export function missionPeriodKey(missionId, now = Date.now()) {
  const d = new Date(now);
  if (String(missionId).startsWith('weekly-')) {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const dow = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - dow);
    const year = t.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const week = Math.ceil((((t - yearStart) / 86400000) + 1) / 7);
    return `mission:${missionId}:week:${year}-W${String(week).padStart(2, '0')}`;
  }
  return `mission:${missionId}:day:${d.toISOString().slice(0, 10)}`;
}

export function bumpMission(userId, missionId, delta = 1) {
  const m = db.prepare('SELECT goal FROM missions WHERE id = ?').get(missionId);
  if (!m) return;
  const period = missionPeriodKey(missionId);
  db.prepare(`INSERT INTO player_claims (user_id, kind, period_key, progress, claimed, amount)
    VALUES (?, 'mission', ?, 0, 0, 0) ON CONFLICT(user_id, kind, period_key) DO NOTHING`).run(userId, period);
  db.prepare(`UPDATE player_claims SET progress = MIN(?, progress + ?), updated_at = datetime('now')
    WHERE user_id = ? AND kind = 'mission' AND period_key = ?`).run(m.goal, delta, userId, period);
}

export function setMissionDone(userId, missionId) {
  const m = db.prepare('SELECT goal FROM missions WHERE id = ?').get(missionId);
  if (!m) return;
  const period = missionPeriodKey(missionId);
  db.prepare(`INSERT INTO player_claims (user_id, kind, period_key, progress, claimed, amount)
    VALUES (?, 'mission', ?, ?, 0, 0)
    ON CONFLICT(user_id, kind, period_key) DO UPDATE SET progress = excluded.progress, updated_at = datetime('now')`).run(userId, period, m.goal);
}

/** `hashed` comes from hashPasswordAsync. */
export function createAccountWithSession(login, nick, hashed, email, device) {
  return walletWrite(() => {
    const welcome = getSetting('welcome_bonus', 100000);
    const start = getSetting('default_balance', 5000) + welcome;
    const { lastInsertRowid: id } = db.prepare('INSERT INTO users (login,nick,password,email,balance,tickets) VALUES (?,?,?,?,0,5)').run(login,nick,hashed,email);
    recordWalletEntry(id, 'welcome', start, 'Welcome bonus');
    db.prepare("INSERT INTO bonus_claims (user_id,claim_key,amount) VALUES (?,'welcome',?)").run(id,welcome);
    return { user: db.prepare('SELECT * FROM users WHERE id=?').get(id), token: newSession(id, device) };
  });
}

/**
 * Turn a guest into a registered account in place: the same row keeps its balance, tickets, missions,
 * history, seats and session. No opening balance is paid again. Null when the row is no longer that guest.
 */
export function upgradeGuestAccount(guest, { login, nick, hashed, email }) {
  const { changes } = db.prepare('UPDATE users SET login=?, nick=?, password=?, email=? WHERE id=? AND login=? AND banned=0 AND deleted_at IS NULL')
    .run(login, nick, hashed, email, guest.id, guest.login);
  return changes === 1 ? db.prepare('SELECT * FROM users WHERE id=?').get(guest.id) : null;
}

export function sessionHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function newSession(userId, device = '', onReplaced) {
  const token = randomUUID();
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  const previous = walletWrite(() => {
    const removed = db.prepare('DELETE FROM sessions WHERE user_id = ? RETURNING token').all(userId);
    db.prepare('INSERT INTO sessions (token,device_id,user_id,expires_at,device) VALUES (?,?,?,?,?)').run(sessionHash(token), randomUUID(), userId, expires, String(device).slice(0, 160));
    return removed;
  });
  // Only disconnect the previous device after the replacement is durable.
  onReplaced?.(previous);
  return token;
}

export function userByToken(token) {
  if (!token) return null;
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND julianday(s.expires_at) > julianday('now') AND u.deleted_at IS NULL`).get(sessionHash(token));
  return row || null;
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, login: u.login, nick: u.nick, email: u.email, avatar: u.avatar,
    is_guest: /^guest_[0-9a-f]{8}-[0-9a-f]{3}$/.test(u.login),
    balance: u.balance, play_chips: u.balance / 100, tickets: u.tickets, gems: u.gems,
    xp: u.xp, pm_played: u.pm_played ?? 0, ocean_points: u.ocean_points ?? 0, trophy_points: u.trophy_points ?? 0, vip_level: u.vip_level, vip_points: u.vip_points, elo: u.elo ?? 1000, is_admin: !!u.is_admin, staff_role: u.staff_role ?? null,
    banned: !!u.banned, chat_muted: !!u.chat_muted, country: u.country, created_at: u.created_at,
  };
}
