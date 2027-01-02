import type { SessionHand } from './sessionStats';
import type { HostSummary, RestoreLoss } from './adminHost';
import type { TvTable } from './tvTable';
import type { NetworkCrown } from './crownSpotlight';
import type { LeaderMetric, LeaderboardResponse } from './leaderboard';
import { appLocale } from './appLocale.ts';
import { confirmSameBuild } from './versionCheck.ts';
import { controlFetch } from './controlFetch.ts';
export type CrownCertificate = { start: string; club: string; nick: string };
export type StaffRole = 'support' | 'community' | 'tournaments' | 'finance' | 'fairplay' | 'viewer';
export type User = {
  clubs?: { slug: string; name: string }[];
  id: number;
  login: string;
  nick: string;
  email: string;
  avatar: string;
  balance: number;
  play_chips: number; // Compatibility units: balance / 100, the same public Play Money wallet.
  tickets: number;
  gems: number;
  xp: number;
  pm_played?: number;
  ocean_points?: number;
  vip_level: number;
  vip_points: number;
  elo?: number;
  is_admin: boolean;
  activeTableId?: string;
  staff_role?: StaffRole | null;
  is_guest?: boolean;
  banned: boolean;
  chat_muted?: boolean;
  country: string;
  created_at: string;
};

export type SeatedPreview = { seat: number; nick: string; stack: number; bot: boolean; country?: string };

export type LobbyTable = {
  id: string;
  name: string;
  game: string;
  category: string;
  sb: number;
  bb: number;
  ante: number;
  min_buyin: number;
  max_buyin: number;
  seats: number;
  speed: string;
  featured: boolean;
  private?: boolean;
  owner_id?: number | null;
  chip_economy?: boolean;
  rakePercent?: number;
  /** Viewer balance for this table's organizer-scoped Cash Chip wallet, when supplied. */
  organizer_balance?: number;
  /** Real occupied seats on the live table, bots included; 0 when the table is not running. */
  players: number;
  /** How many of `players` are bots. */
  bots?: number;
  /** Public seat data for the lobby preview (nick, stack, seat). */
  seated?: SeatedPreview[];
  /** Players in this table's wait list (real queue length). */
  wait: number;
  /** Group-wide wait count, when supplied by the lobby contract. */
  groupWait?: number;
  /** Empty seats held by another player (manual reservation or waitlist offer). */
  heldSeats?: number;
  /** Caller's 1-based position in this table's wait list; 0 when not queued. */
  myWait?: number;
  avgPot: number;
  vpip: number;
  pro?: boolean;
  handsPerHour: number;
  running: boolean;
};

/** One Rush pool row from `/api/lobby` `rushPools` (P0 slice R3): every table of one game + stake. */
export type RushPool = {
  /** `game:sb/bb`, the pool the server moves players within. */
  poolKey: string;
  /** `game:sb/bb:seats`, the group wait-list key. */
  groupKey: string;
  game: string;
  category: string;
  sb: number;
  bb: number;
  seats: number;
  min_buyin: number;
  max_buyin: number;
  featured: boolean;
  /** Tables in the pool. */
  tables: number;
  /** Seated players summed across the pool's tables. */
  players: number;
  /** How many of those players are bots. */
  bots?: number;
  /** Always 0 until a "pro" player is defined. */
  pros: number;
  /** Hands saved across the pool in the last hour. */
  handsPerHour: number;
  /** First pool table with a free seat; null when every table is full. */
  firstFree: string | null;
  /** Table queues plus the pool's group queue. */
  wait: number;
};

/** One `/api/lobby` `rushLeaderboard` row: today's Cash Drops + Rush pot wins, play money cents. */
export type RushLeaderRow = {
  rank: number;
  userId: number;
  nick: string;
  country: string;
  /** The account is one of the scheduled bots. */
  isBot?: boolean;
  won: number;
};

/** Where a wait-list queue points: one table, or any table in a lobby group (`game:sb/bb:seats`). */
export type WaitlistTarget =
  | { kind: 'table'; tableId: string; groupKey?: undefined }
  | { kind: 'group'; groupKey: string; tableId?: undefined };

/** Join answer: room was found (join the table over the socket) or the caller was queued. */
export type WaitlistJoinResult =
  | { status: 'seat'; tableId: string; seat?: number }
  | ({ status: 'queued'; position: number; size: number; queueKey: string } & WaitlistTarget);

export type WaitlistQueue = { queueKey: string; position: number; size: number; tableName?: string } & WaitlistTarget;

/** One typed tournament ticket: a seat in one event, or a value ticket for any Play Money event at that price. */
export type MyTicket = {
  id: number; kind: 'seat' | 'value'; state: 'issued' | 'redeemed' | 'expired' | 'paid_out'; value: number | null;
  expiresAt: string | null; targetName: string | null; sourceReference: string;
};
/** A request sent from Help & Support. Staff answer it in the player's Messages. */
export type SupportRequestSummary = {
  id: number; subject: string; status: 'open' | 'answered' | 'closed';
  created_at: string; answered_at: string | null; closed_at: string | null;
};
export type WaitlistOffer = { tableId: string; tableName: string; seat: number; deadline: number; holdMs: number; queueKey?: string };

export type MyWaitlists = { queues: WaitlistQueue[]; offers: WaitlistOffer[] };

/** SSE `waitlist_update` from /api/notifications/stream. Position 0 = no longer queued. */
export type WaitlistUpdateEvent = { type: 'waitlist_update'; queueKey: string; position: number; size: number } & WaitlistTarget;

/** Admin monitor (GET /api/admin/waitlists): one non-empty table or group queue. */
export type AdminWaitlistQueue = {
  queueKey: string;
  name: string;
  length: number;
  positions: { userId: number; nick: string; position: number; waitingMs: number }[];
  held: { userId: number; nick: string; tableId: string; tableName: string; seat: number; deadline: number; remainingMs: number }[];
  oldestWaitMs: number;
} & WaitlistTarget;

export type AdminWaitlists = { queues: AdminWaitlistQueue[]; totals: { queues: number; waiting: number; held: number } };

/** Admin chat moderation (GET /api/admin/chat): one persisted table-chat line. */
export type AdminChatLine = { id: number; channel: string; user_id: number | null; nick: string; text: string; created_at: string; canModerate: boolean };

export type AdminChatTable = { tableId: string; name: string; count: number; lastAt: string };

export type AdminChatFeed = { messages: AdminChatLine[]; tables: AdminChatTable[] };

/** Admin audit log (GET /api/admin/audit): one row, newest first. */
export type AdminAuditRow = { id: number; actor: string | null; action: string; detail: string | null; created_at: string; undo: 'possible' | 'done' | null };
export type AdminControl = {
  history: { records: number; writing: boolean; check: { ok: boolean; records: number; problems: string[]; checkedAt: string } | null };
  limits: { dailyChips: number; confirmAboveChips: number; issuedTodayChips: number };
};

/** Audit filters; empty strings mean "any". `limit` is clamped server-side to 1..1000. */
export type AdminAuditFilters = { actor: string; action: string; q: string; limit: number; before?: number };

export type AdminAuditPage = { log: AdminAuditRow[]; filters: AdminAuditFilters; hasMore: boolean };

export type AdminReportStatus = 'all' | 'open' | 'resolved' | 'dismissed';

/** A player report with both nicknames (GET /api/admin/reports). */
export type AdminReport = {
  id: number; reporter_id: number; target_id: number; reporter_nick: string; target_nick: string; reason: string; detail: string | null;
  hand_id: string | null; status: Exclude<AdminReportStatus, 'all'>; created_at: string; resolved_at: string | null;
};

/** Two accounts that sat at one table from the same connection. */
export type SharedSeatPair = {
  id: number; user_a: number; user_b: number; nick_a: string; nick_b: string; minutes: number; same_browser: number;
  cash_chips: number; last_table: string; first_seen: string; last_seen: string;
};

/** Query string for the audit route; blank filters are left out. */
export function auditQuery(filters: Partial<AdminAuditFilters>, format?: 'csv'): string {
  const entries = [
    ['actor', filters.actor?.trim() ?? ''],
    ['action', filters.action?.trim() ?? ''],
    ['q', filters.q?.trim() ?? ''],
    ['limit', filters.limit ? String(filters.limit) : ''],
    ['before', filters.before ? String(filters.before) : ''],
    ['format', format ?? ''],
  ].filter(([, value]) => value !== '');
  return new URLSearchParams(entries).toString();
}

/** Why the sign-in page refused a locked account (server/sanctions.js). `ticket` allows one appeal. */
export type AccountLock = { until: string | null; message: string; appeal: 'open' | 'accepted' | 'refused' | null; answer: string; ticket: string | null };

/** Admin transactions (GET /api/admin/transactions): every ledger column plus the user's login and nick. */
export type AdminTransactionRow = {
  id: number; user_id: number; kind: string; currency: string; amount: number; balance_after: number;
  memo: string | null; created_at: string; login: string | null; nick: string | null;
};

/** Transaction filters; empty strings mean "any". `limit` is clamped server-side to 1..1000. */
/** Search fields of the admin hand list; an empty string means no filter. */
export type AdminHandFilters = { player: string; table: string; tournament: string; game: string; from: string; to: string; minPot: string };
export type AdminHandRow = {
  id: number; hand_id: string | null; hand_no: number; table_id: string; table_name: string; tournament_id: string | null; game: string;
  board: string; pot: number; created_at: string; players: { id: number | null; nick: string | null; isBot: boolean; win: number }[];
};
export type AdminHandsPage = { hands: AdminHandRow[]; hasMore: boolean; player: { id: number; nick: string; login: string } | null; olderHandsWaiting: number };
export type AdminTransactionFilters = { q: string; kind: string; limit: number; before?: number };

export type AdminTransactionPage = { transactions: AdminTransactionRow[]; filters: AdminTransactionFilters; hasMore: boolean };

/** Query string for the transactions route; blank filters are left out. */
export function transactionsQuery(filters: Partial<AdminTransactionFilters>, format?: 'csv'): string {
  const entries = [
    ['q', filters.q?.trim() ?? ''],
    ['kind', filters.kind?.trim() ?? ''],
    ['limit', filters.limit ? String(filters.limit) : ''],
    ['before', filters.before ? String(filters.before) : ''],
    ['format', format ?? ''],
  ].filter(([, value]) => value !== '');
  return new URLSearchParams(entries).toString();
}

/** Admin users list (GET /api/admin/users) status filter. */
export type AdminUserStatus = 'all' | 'active' | 'admin' | 'staff' | 'organizer' | 'creator' | 'banned' | 'muted';

/** Users-list filters. `limit` is clamped server-side to 1..200 (default 50); `offset` is 0-based. */
export type AdminUserFilters = { q: string; status: AdminUserStatus; limit: number; offset: number };

/** One page of users plus the total match count and the count of active (unbanned) admins. */
export type AdminUserPage = { users: User[]; total: number; filters: AdminUserFilters; activeAdmins: number };

/** Query string for the users list; defaults (`status=all`, `offset=0`) and empty values are omitted. */
export function usersQuery(filters: Partial<AdminUserFilters>): string {
  const entries = [
    ['q', filters.q?.trim() ?? ''],
    ['status', filters.status && filters.status !== 'all' ? filters.status : ''],
    ['limit', filters.limit ? String(filters.limit) : ''],
    ['offset', filters.offset ? String(filters.offset) : ''],
  ].filter(([, value]) => value !== '');
  return new URLSearchParams(entries).toString();
}

const TOKEN_KEY = 'ggpoker.token';
let cookieSessionActive = false;

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(t: string | null) {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

export function setCookieSessionActive(active: boolean) {
  cookieSessionActive = Boolean(active);
}

export function hasAuthSession() {
  return Boolean(getToken()) || cookieSessionActive;
}

/**
 * Sends an action that names what was reviewed, and only to a server of this build (see confirmSameBuild).
 * The development server hands out a build of its own on every start, so it is not asked.
 */
export const toSameBuild = <T>(send: () => Promise<T>): Promise<T> => (import.meta.env.DEV ? send() : confirmSameBuild().then(send));

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as any) };
  if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await controlFetch(path, { ...options, headers });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    (err as any).status = res.status;
    (err as any).code = data?.code;
    if (data?.lock) (err as any).lock = data.lock;
    throw err;
  }
  return data as T;
}

const BACKUP_FALLBACK_NAME = 'openplayers-backup.db';

/** Pull a safe `openplayers-backup-*.db` name out of a content-disposition header. */
export function backupFilenameFrom(disposition: string | null): string {
  const m = disposition?.match(/filename="(openplayers-backup-\d{8}-\d{6}\.db)"/);
  return m ? m[1] : BACKUP_FALLBACK_NAME;
}

export const RESTORE_CONFIRM_WORD = 'RESTORE';

/** One server-side snapshot (GET /api/admin/backups): newest first. */
export type AdminSnapshot = { id: string; size: number; createdAt: string };
export type AdminSnapshotList = { snapshots: AdminSnapshot[]; retention: number };
export type AdminSnapshotCreated = { snapshot: AdminSnapshot & { integrity: 'ok' }; pruned: string[]; retention: number };

export type AccountEmail = { enabled: boolean; available: boolean; email: string; confirmed: boolean };

export const api = {
  beatBots: (body: object) => request<import("./academy").AcademyState>("/api/beat-bots", { method:"POST", body:JSON.stringify(body) }),
  hostTable: (data: { name: string; game: string; seats: number; sb: number; bb: number; min_buyin: number; max_buyin: number; bombPot?: boolean; start_at?: string; idempotencyKey?: string; freeWeekOnly?: boolean; economy?: 'play_money' | 'organizer' }) =>
    request<{ id: string }>('/api/tables/host', { method: 'POST', body: JSON.stringify(data) }),
  hostTables: () => request<{ tables: Array<any & { play_money?: number; fundedSeats?: Array<{ userId: number; nick: string; stack: number; isBot: boolean; inHand: boolean }> }> }>('/api/tables/host'),
  joinTableWaitlist: (tableId: string) =>
    request<WaitlistJoinResult>(`/api/tables/${encodeURIComponent(tableId)}/waitlist`, { method: 'POST' }),
  leaveTableWaitlist: (tableId: string) =>
    request<{ ok: true; left: boolean }>(`/api/tables/${encodeURIComponent(tableId)}/waitlist`, { method: 'DELETE' }),
  joinGroupWaitlist: (groupKey: string) =>
    request<WaitlistJoinResult>(`/api/lobby/groups/${encodeURIComponent(groupKey)}/waitlist`, { method: 'POST' }),
  leaveGroupWaitlist: (groupKey: string) =>
    request<{ ok: true; left: boolean }>(`/api/lobby/groups/${encodeURIComponent(groupKey)}/waitlist`, { method: 'DELETE' }),
  myWaitlists: () => request<MyWaitlists>('/api/waitlists/me'),
  hostTournament: (data: Record<string, unknown> & { idempotencyKey?: string }) => request<{ id: string }>('/api/tournaments/host', { method: 'POST', body: JSON.stringify(data) }),
  hostTournaments: () => request<{ tournaments: any[]; coreTypes?: Record<string, Record<string, { supported: boolean; reason: string }>> }>('/api/tournaments/host'),
  deleteHostTournament: (id: string) => request<any>(`/api/tournaments/host/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  tournament: (id: string, players?: { offset: number; limit: number; search: string }) => {
    const query=players ? '?'+new URLSearchParams({playersOffset:String(players.offset),playersLimit:String(players.limit),playersSearch:players.search}) : '';
    return request<TournamentDetail>(`/api/tournaments/${encodeURIComponent(id)}${query}`);
  },
  deleteHostTable: (id: string) => request<any>(`/api/tables/host/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  cleanupHostTable: (id: string) => request<{ ok: true; seatsResolved: number; chipsReturned: number; practiceChipsRemoved: number }>(`/api/tables/host/${encodeURIComponent(id)}/cleanup`, { method: 'POST', body: '{}' }),
  hostMutes: (id: string) => request<{ muted: any[] }>(`/api/tables/host/${encodeURIComponent(id)}/mutes`),
  muteHostPlayer: (id: string, userId: number, muted: boolean) => request<any>(`/api/tables/host/${encodeURIComponent(id)}/mutes`, { method: 'POST', body: JSON.stringify({ userId, muted }) }),
  login: (login: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ login, password }) }),
  /** `keepGuest` turns the signed-in guest into this account; `keptGuest` in the answer says that it did. */
  register: (data: { login: string; nick: string; password: string; email?: string; keepGuest?: boolean }) =>
    request<{ token: string; user: User; keptGuest?: boolean }>('/api/auth/register', { method: 'POST', body: JSON.stringify(data) }),
  guest: () => request<{ token: string; user: User }>('/api/auth/guest', { method: 'POST', body: '{}' }),
  propBets: (type = '') => request<PropBetBoard>(`/api/propbets${type ? `?type=${encodeURIComponent(type)}` : ''}`),
  propBet: (id: number) => request<{ bet: PropBet }>(`/api/propbets/${encodeURIComponent(id)}`),
  createPropBet: (data: PropBetDraft) => request<{ bet: PropBet; balance: number }>('/api/propbets', { method: 'POST', body: JSON.stringify(data) }),
  joinPropBet: (id: number) => request<{ bet: PropBet; balance: number }>(`/api/propbets/${encodeURIComponent(id)}/join`, { method: 'POST', body: '{}' }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  session: () => request<{ authenticated: boolean; user: User | null; settings: any }>('/api/auth/session'),
  me: () => request<{ user: User; settings: any }>('/api/me'),
  myTickets: () => request<{ tickets: MyTicket[] }>('/api/me/tickets'),
  saveSettings: (settings: any) => request('/api/me/settings', { method: 'POST', body: JSON.stringify(settings) }),
  setNick: (nick: string) => request<{ nick: string }>('/api/me/nick', { method: 'POST', body: JSON.stringify({ nick }) }),
  setAvatar: (avatar: string) => request('/api/me/avatar', { method: 'POST', body: JSON.stringify({ avatar }) }),
  lobby: () => request<any>('/api/lobby'),
  tv: () => request<{ tables: TvTable[] }>('/api/tv'),
  brand: () => request<{ logo?: string; promo?: string; intro?: string; introWide?: string; introSeconds?: number; macApp?: string }>('/api/brand'),
  tournaments: () => request<{ tournaments: any[]; registered: string[] }>('/api/tournaments'),
  sundayCrownUpcoming: () => request<{ editions: NetworkCrown[]; viewerId: number | null }>('/api/sunday-crown/upcoming'),
  invitationTerms: (id: string, invite: string) => request<{ id: string; name: string; buyin: number; fee: number; chip_economy: number; n_stacks: number; starting_stack: number }>(`/api/tournaments/${encodeURIComponent(id)}/invitation`, { method: 'POST', body: JSON.stringify({ invite }) }),
  tournamentInviteLink: async (id: string) => {
    const { invite } = await request<{ invite: string }>(`/api/tournaments/${encodeURIComponent(id)}/invite`, { method: 'POST' });
    return `${location.origin}/#/tournaments?${new URLSearchParams({ id, invite })}`;
  },
  flipFlights: (id: string,invite?:string) => request<{ goAt?: number | null; legacy?: boolean; flights: { flight: number; open: boolean; stacks: number; closesAt:number; phase:'registering'|'running'|'completed'|'closed'; qualifiedPlayers:{rank:number;id:number;nick:string;country:string;chips:number}[]; summary:{players:number;stackPurchases:number;playersLeft:number;qualifiers:number;qualifyingChips:number;stacks:{largest:number;smallest:number;average:number;total:number}|null} }[] }>(`/api/tournaments/${encodeURIComponent(id)}/flip-flights`,{headers:invite?{'x-tournament-invite':invite}:{}}),
  // `holder` is the account the page kept the invitation for: the server refuses it for any other.
  registerTourney: (id: string, invite?: { token: string; holder: number }, entry?: {flight?:number;flights?:number[];stacks?:number}, startStacks?: number, ticketId?: number) => request<{ok: true; reentry?: boolean; ticketKind?: 'seat' | 'value'}>(`/api/tournaments/${encodeURIComponent(id)}/register${ticketId ? '?ticketId=' + ticketId : ''}`, { method: 'POST', body: JSON.stringify({ ...(invite ? { invite: invite.token, inviteHolder: invite.holder } : {}), ...entry, ...(startStacks ? { startStacks } : {}) }) }),
  unregisterTourney: (id: string, flight?: number) => request(`/api/tournaments/${encodeURIComponent(id)}/unregister`, { method: 'POST', body: JSON.stringify(flight == null ? {} : { flight }) }),
  mttDeal: (id: string, action: 'request' | 'withdraw' | 'accept' | 'reject') =>
    request<{ ok: boolean; deal: any; accepted?: boolean; declined?: boolean }>(`/api/tournaments/${encodeURIComponent(id)}/deal`, { method: 'POST', body: JSON.stringify({ action }) }),
  /** One key per purchase decision: a retry or a second tab with the same key is charged once. */
  tournamentRebuy: (id: string, idempotencyKey: string) =>
    request<{ ok: boolean; stack: number; rebuysUsed: number; prizePool: number; duplicate?: boolean }>(`/api/tournaments/${encodeURIComponent(id)}/rebuy`, { method: 'POST', body: JSON.stringify({ idempotencyKey }) }),
  declineTournamentRebuy: (id: string, offerUntil: number) =>
    request<{ ok: boolean }>(`/api/tournaments/${encodeURIComponent(id)}/rebuy/decline`, { method: 'POST', body: JSON.stringify({ offerUntil }) }),
  tournamentAddon: (id: string, idempotencyKey: string) =>
    request<{ ok: boolean; stack?: number; prizePool: number; duplicate?: boolean }>(`/api/tournaments/${encodeURIComponent(id)}/addon`, { method: 'POST', body: JSON.stringify({ idempotencyKey }) }),
  tournamentAddStack: (id: string, count = 1) =>
    request<{ ok: boolean; stack: number; reserveStacks: number }>(`/api/tournaments/${encodeURIComponent(id)}/add-stack`, { method: 'POST', body: JSON.stringify({ count }) }),
  tournamentPickSeat: (id: string, seat: number) =>
    request<{ ok: boolean; seatIndex: number; remaining: number }>(`/api/tournaments/${encodeURIComponent(id)}/pick-seat`, { method: 'POST', body: JSON.stringify({ seat }) }),
  cashier: () => request<any>('/api/cashier'),
  notifications: (all = false) => request<{ items: any[]; unread: number }>(`/api/notifications${all ? '?all=1' : ''}`),
  mysteryFeed: () => request<{ total: number; items: any[] }>('/api/mystery/feed'),
  elo: (game: string = 'all') => request<{ leaders: any[]; me: any; game: string }>(`/api/elo${game === 'all' ? '' : '?game=' + encodeURIComponent(game)}`),
  reportPlayer: (targetId: number, reason: string, detail: string, handId?: string) => request<any>('/api/reports', { method: 'POST', body: JSON.stringify({ targetId, reason, detail, handId }) }),
  markNotificationsRead: (keys: string[]) => request<any>('/api/notifications/read', { method: 'POST', body: JSON.stringify({ keys }) }),
  // One page of the conversation list: the newest, or those whose last message comes before message `before`.
  messages: (before?: number) =>
    request<{ threads: any[]; olderBefore?: number | null }>(`/api/messages${before ? `?before=${before}` : ''}`),
  support: {
    mine: () => request<{ requests: SupportRequestSummary[] }>('/api/support'),
    send: (subject: string, message: string) => request<{ ok: true; id: number }>('/api/support', { method: 'POST', body: JSON.stringify({ subject, message }) }),
  },
  myCrown: () => request<{wins:number; certificates:CrownCertificate[]}>('/api/me/crown'),
  userProfile: (id: number) => request<any>(`/api/users/${encodeURIComponent(id)}/profile`),
  addFriend: (nick: string) => request<any>('/api/friends/requests', { method: 'POST', body: JSON.stringify({ nick }) }),
  friendRequests: () => request<{ incoming: any[]; outgoing: any[] }>('/api/friends/requests'),
  respondFriendRequest: (fromId: number, action: 'accept' | 'decline') => request<any>(`/api/friends/requests/${encodeURIComponent(fromId)}`, { method: 'POST', body: JSON.stringify({ action }) }),
  // One page of a conversation: the newest messages, or those before message `before`.
  messageThread: (peerId: number, before?: number) =>
    request<{ messages: any[]; hasEarlier?: boolean }>(`/api/messages/${encodeURIComponent(peerId)}${before ? `?before=${before}` : ''}`),
  sendMessage: (peerId: number, message: string) => request<any>('/api/messages', { method: 'POST', body: JSON.stringify({ peerId, message }) }),
  // Marks read what My Page has shown of a conversation: messages from oldest to newest.
  markMessagesRead: (peerId: number, oldest: number, newest: number) =>
    request<{ ok: true; marked: number }>(`/api/messages/${encodeURIComponent(peerId)}/read`, { method: 'POST', body: JSON.stringify({ oldest, newest }) }),
  claimBonus: (id: string) => request<any>('/api/cashier/bonus', { method: 'POST', body: JSON.stringify({ id }) }),
  deposit: (amount: number, method?: string, key?: string) => request<any>('/api/cashier/deposit', { method: 'POST', headers: key ? { 'idempotency-key': key } : {}, body: JSON.stringify({ amount, method }) }),
  withdraw: (amount: number, method?: string, key?: string) => request<any>('/api/cashier/withdraw', { method: 'POST', headers: key ? { 'idempotency-key': key } : {}, body: JSON.stringify({ amount, method }) }),
  hands: () => request<{ hands: any[] }>('/api/hands'),
  sessionHands: (tableId: string, after = 0) => request<{ hands: SessionHand[]; gapMs: number | null }>(`/api/hands/session?table=${encodeURIComponent(tableId)}&after=${after}`),
  setHandHidden: (id: number, hidden: boolean) => request<{ ok: boolean; hidden: boolean }>(`/api/hands/${encodeURIComponent(id)}/hidden`, { method: 'POST', body: JSON.stringify({ hidden }) }),
  missions: () => request<{ missions: any[] }>('/api/missions'),
  claimMission: (id: string) => request<any>(`/api/missions/${encodeURIComponent(id)}/claim`, { method: 'POST' }),
  leaderboard: (metric: LeaderMetric = 'trophies') => request<LeaderboardResponse>(`/api/leaderboard?metric=${metric}`),
  ocean: () => request<any>('/api/ocean'),
  buyOcean: (item: string) => request<any>('/api/ocean/buy', { method: 'POST', body: JSON.stringify({ item }) }),
  trophies: () => request<any>('/api/trophies'),
  buyTrophy: (id: string) => request<any>('/api/trophies/buy', { method: 'POST', body: JSON.stringify({ id }) }),
  forgeTrophy: (id: string) => request<any>('/api/trophies/forge', { method: 'POST', body: JSON.stringify({ id }) }),
  sessions: () => request<{ sessions: any[] }>('/api/sessions'),
  revokeSession: (id: string) => request<any>(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  revokeOtherSessions: () => request<any>('/api/sessions', { method: 'DELETE' }),
  changePassword: (current: string, next: string) => request<{ ok: true; recoveryCancelled?: boolean }>('/api/password', { method: 'POST', body: JSON.stringify({ current, next }) }),
  accountEmail: () => request<AccountEmail>('/api/account/email'),
  setAccountEmail: (email: string, password: string) => request<{ ok: true }>('/api/account/email', { method: 'POST', body: JSON.stringify({ email, password }) }),
  confirmEmail: (token: string, password: string) => request<{ ok: true }>('/api/auth/email/confirm', { method: 'POST', body: JSON.stringify({ token, password }) }),
  emailReset: () => request<{ enabled: boolean }>('/api/auth/forgot'),
  askForReset: (login: string) => request<{ ok: true }>('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ login }) }),
  resetByEmail: (token: string, password: string) =>
    request<{ token: string; user: User; recoveryCancelled: boolean }>('/api/auth/reset', { method: 'POST', body: JSON.stringify({ token, password }) }),
  recoveryStatus: () => request<{ available: boolean; active: boolean; createdAt: string | null }>('/api/account/recovery'),
  createRecoveryCode: (password: string) => request<{ code: string }>('/api/account/recovery', { method: 'POST', body: JSON.stringify({ password }) }),
  appeal: (ticket: string, text: string) => request<{ ok: true }>('/api/auth/appeal', { method: 'POST', body: JSON.stringify({ ticket, text }) }),
  recoverAccount: (login: string, code: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/recover', { method: 'POST', body: JSON.stringify({ login, code, password }) }),
  friends: () => request<{ friends: any[] }>('/api/friends'),
  removeFriend: (id: number) => request<any>(`/api/friends/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  honeymoon: () => request<any>('/api/honeymoon'),
  claimHoneymoon: (step: string) => request<any>('/api/honeymoon/claim', { method: 'POST', body: JSON.stringify({ step }) }),
  ggcare: () => request<any>('/api/ggcare'),
  claimCare: () => request<any>('/api/ggcare/claim', { method: 'POST' }),
  claimDaily: () => request<{ amount: number }>('/api/rewards/daily', { method: 'POST' }),
  rewardsDaily: () => request<{
    claimed: boolean; amount: number;
    wheel: { claimed: boolean; amount: number; prizes: number[] };
  }>('/api/rewards/daily'),
  spin: () => request<{ index: number; amount: number }>('/api/rewards/spin', { method: 'POST' }),
  admin: {
    closeLiveTable: (id: string) => request<{ ok: true }>(`/api/admin/live/${encodeURIComponent(id)}/close`, { method: 'POST' }),
    reports: ({ status, limit, offset }: { status: AdminReportStatus; limit: number; offset: number }) =>
      request<{ reports: AdminReport[]; total: number }>(`/api/admin/reports?status=${status}&limit=${limit}&offset=${offset}`),
    hands: (filters: Partial<AdminHandFilters> & { before?: number; limit?: number } = {}) => {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value).map(([key, value]) => [key, String(value)]));
      return request<AdminHandsPage>(`/api/admin/hands?${query}`);
    },
    hand: (id: string) => request<{ hand: any }>(`/api/admin/hands/${encodeURIComponent(id)}`),
    reportAction: (id: number, action: 'resolve' | 'dismiss') => request<any>(`/api/admin/reports/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ action }) }),
    sharedSeats: () => request<{ pairs: SharedSeatPair[] }>('/api/admin/shared-seats'),
    sharedSeatsReviewed: (id: number) => request<{ ok: true }>(`/api/admin/shared-seats/${encodeURIComponent(id)}`, { method: 'POST' }),
    rotationHealth: () => request<any>('/api/admin/rotation-health'),
    stats: () => request<any>('/api/admin/stats'),
    platform: () => request<any>('/api/admin/platform'),
    tournamentsLive: () => request<any>('/api/admin/tournaments/live'),
    snapshotTournament: (id: string) => request<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/snapshot`, { method: 'POST' }),
    snapshotAllTournaments: () => request<any>('/api/admin/tournaments/snapshot-all', { method: 'POST' }),
    advanceTournamentLevel: (id: string, delta = 1) => request<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/level`, { method: 'POST', body: JSON.stringify({ delta }) }),
    tournamentAudit: (id: string, filters: { limit?: number; offset?: number; walletLimit?: number; walletOffset?: number } = {}) => request<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/audit?limit=${filters.limit || 50}&offset=${filters.offset || 0}&walletLimit=${filters.walletLimit || 50}&walletOffset=${filters.walletOffset || 0}`),
    users: (filters: Partial<AdminUserFilters> = {}) => {
      const query = usersQuery(filters);
      return request<AdminUserPage>(`/api/admin/users${query ? `?${query}` : ''}`);
    },
    userAction: (id: number, body: any) => request(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify(body) }),
    provisionOrganizer: (body: any) => request('/api/admin/organizers', { method: 'POST', body: JSON.stringify(body) }),
    provisionCreator: (body: any) => request('/api/admin/creators', { method: 'POST', body: JSON.stringify(body) }),
    tables: () => request<{ tables: any[] }>('/api/admin/tables'),
    saveTable: (body: any) => request('/api/admin/tables', { method: 'POST', body: JSON.stringify(body) }),
    tournaments: () => request<{ tournaments: any[]; paidFlipEnabled: boolean }>('/api/admin/tournaments'),
    saveTournament: (body: any) => request('/api/admin/tournaments', { method: 'POST', body: JSON.stringify(body) }),
    stuckFlows: () => request<AdminStuckFlows>('/api/admin/stuck-flows'),
    cancelTournament: (id: string, startAt: string, run?: string) => toSameBuild(() => request<{ ok: boolean; refunds?: unknown[] }>(`/api/admin/tournaments/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ startAt, run }) })),
    bindSatelliteTarget: (id: string, target_tournament_id: string | null) => request(`/api/admin/tournaments/${encodeURIComponent(id)}/satellite-target`, { method: 'POST', body: JSON.stringify({ target_tournament_id }) }),
    banners: () => request<{ banners: any[] }>('/api/admin/banners'),
    saveBanner: (body: any) => request('/api/admin/banners', { method: 'POST', body: JSON.stringify(body) }),
    missions: () => request<{ missions: any[] }>('/api/admin/missions'),
    saveMission: (body: any) => request('/api/admin/missions', { method: 'POST', body: JSON.stringify(body) }),
    settings: () => request<{ settings: any }>('/api/admin/settings'),
    saveSettings: (body: any) => request('/api/admin/settings', { method: 'POST', body: JSON.stringify(body) }),
    adjustJackpot: (amount: number, reason: string, reference: string) => request<{ ok: true; jackpot: number }>('/api/admin/jackpot', { method: 'POST', body: JSON.stringify({ amount, reason, reference }) }),
    audit: (filters: Partial<AdminAuditFilters> = {}) => {
      const query = auditQuery(filters);
      return request<AdminAuditPage>(`/api/admin/audit${query ? `?${query}` : ''}`);
    },
    undo: (id: number) => request<{ ok: true }>(`/api/admin/audit/${encodeURIComponent(id)}/undo`, { method: 'POST' }),
    control: (verify = false) => request<AdminControl>(`/api/admin/control${verify ? '?verify=1' : ''}`),
    confirmLogin: (password: string) => request<{ ok: true; until: string }>('/api/admin/confirm-login', { method: 'POST', body: JSON.stringify({ password }) }),
    auditCsv: async (filters: Partial<AdminAuditFilters>) => {
      const r = await controlFetch(`/api/admin/audit?${auditQuery(filters, 'csv')}`, { headers: { authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error(r.status === 403 ? 'Admin access required' : `Export failed (${r.status})`);
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = 'audit.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    },
    transactions: (filters: Partial<AdminTransactionFilters> = {}) => {
      const query = transactionsQuery(filters);
      return request<AdminTransactionPage>(`/api/admin/transactions${query ? `?${query}` : ''}`);
    },
    transactionKinds: () => request<{ kinds: string[] }>('/api/admin/transactions/kinds'),
    transactionsCsv: async (filters: Partial<AdminTransactionFilters>) => {
      const r = await controlFetch(`/api/admin/transactions?${transactionsQuery(filters, 'csv')}`, { headers: { authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error(r.status === 403 ? 'Admin access required' : `Export failed (${r.status})`);
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = 'transactions.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    },
    waitlists: () => request<AdminWaitlists>('/api/admin/waitlists'),
    clearWaitlist: (target: { tableId: string } | { groupKey: string }) =>
      request<{ ok: true; removed: number; released: number }>('/api/admin/waitlists/clear', { method: 'POST', body: JSON.stringify(target) }),
    chat: (message: string) => request('/api/admin/chat', { method: 'POST', body: JSON.stringify({ message }) }),
    chatFeed: (tableId?: string, limit = 100, dealer = false) => {
      const query = new URLSearchParams({ limit: String(limit), ...(tableId ? { tableId } : {}), ...(dealer ? { dealer: '1' } : {}) });
      return request<AdminChatFeed>(`/api/admin/chat?${query}`);
    },
    deleteChatLine: (id: number) =>
      request<{ ok: true; id: number; channel: string }>(`/api/admin/chat/${encodeURIComponent(id)}/delete`, { method: 'POST' }),
    saveBrand: (slot: string, dataUrl: string) => request('/api/admin/brand', { method: 'POST', body: JSON.stringify({ slot, dataUrl }) }),
    resetBrand: (slot: string) => request(`/api/admin/brand/${encodeURIComponent(slot)}`, { method: 'DELETE' }),
    /** Download a consistent SQLite snapshot; resolves with the server-chosen filename. */
    backup: async (): Promise<string> => {
      const r = await controlFetch('/api/admin/backup', { headers: { authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error(r.status === 403 ? 'Admin access required' : `Backup failed (${r.status})`);
      const filename = backupFilenameFrom(r.headers.get('content-disposition'));
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = filename; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return filename;
    },
    /** Queue a backup restore; the server applies it on its next restart. */
    restore: async (file: Blob, confirm: string): Promise<{ ok: true; requiresRestart: true }> => {
      // Compressed, a database is about a seventh of its size.
      const body = await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob();
      return request('/api/admin/restore', { method: 'POST', body, headers: { 'content-type': 'application/octet-stream', 'content-encoding': 'gzip', 'x-confirm': confirm } });
    },
    cancelRestore: () => request<{ ok: true }>('/api/admin/restore', { method: 'DELETE' }),
    /** What the server's helper reports, and the few things it can be asked. */
    host: () => request<HostSummary>('/api/admin/host'),
    pendingRestorePreview: () => request<RestoreLoss>('/api/admin/host/restore-preview'),
    snapshotPreview: (id: string) => request<RestoreLoss>(`/api/admin/backups/${encodeURIComponent(id)}/preview`),
    hostBackup: () => request<unknown>('/api/admin/host/backup', { method: 'POST' }),
    hostRestoreTest: () => request<unknown>('/api/admin/host/restore-test', { method: 'POST' }),
    hostRollback: (target: string, current: string, reason: string) => request<unknown>('/api/admin/host/rollback', { method: 'POST', body: JSON.stringify({ target, current, reason }) }),
    hostApplyRestore: (queuedAt: string, reason: string) => request<unknown>('/api/admin/host/apply-restore', { method: 'POST', body: JSON.stringify({ queuedAt, reason }) }),
    hostStart: (id: string) => request<unknown>('/api/admin/host/start', { method: 'POST', body: JSON.stringify({ id }) }),
    hostCancel: (id: string) => request<unknown>('/api/admin/host/cancel', { method: 'POST', body: JSON.stringify({ id }) }),
    /** Server-side snapshots: list, create (integrity checked and pruned), download, delete, restore. */
    snapshots: () => request<AdminSnapshotList>('/api/admin/backups'),
    createSnapshot: () => request<AdminSnapshotCreated>('/api/admin/backups', { method: 'POST' }),
    deleteSnapshot: (id: string) => request<{ ok: true; deleted: string }>(`/api/admin/backups/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    restoreSnapshot: (id: string, confirm: string) => request<{ ok: true; requiresRestart: true; snapshot: string }>(
      `/api/admin/backups/${encodeURIComponent(id)}/restore`, { method: 'POST', body: JSON.stringify({ confirm }) },
    ),
    downloadSnapshot: async (id: string): Promise<void> => {
      const r = await controlFetch(`/api/admin/backups/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error(r.status === 404 ? 'Snapshot not found' : `Download failed (${r.status})`);
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = id; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    },
    /** Copy a cash table to a new, disabled "(copy)" table; resolves with the new id and name. */
    duplicateTable: (id: string) => request<{ ok: true; id: string; name: string }>('/api/admin/tables/duplicate', { method: 'POST', body: JSON.stringify({ id }) }),
    exportCsv: async (kind: string, filters?: { q: string; status: string }) => {
      const query = filters ? '?' + new URLSearchParams(filters) : '';
      const r = await controlFetch(`/api/admin/export/${kind}${query}`, { headers: { authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error('Export failed');
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `openplayers-${kind}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    },
  },
};

/** Cash Chip and Spin states that hold chips and that nothing resolves while the server runs. */
export type AdminStuckFlows = {
  checkedAt: string;
  stuckAfterHours: number;
  total: number;
  groups: Record<string, Record<string, unknown>[]>;
  errors: Record<string, string>;
};

export function money(cents: number | null | undefined, compact = false) {
  const v = (cents || 0) / 100;
  if (compact) {
    if (Math.abs(v) >= 1_000_000) return '$' + (v / 1_000_000).toFixed(2).replace(/\.?0+$/, '') + 'M';
    if (Math.abs(v) >= 1000) return '$' + (v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return '$' + Math.round(v).toLocaleString(appLocale());
  }
  return '$' + v.toLocaleString(appLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function chips(cents: number) {
  return (cents / 100).toLocaleString(appLocale(), { maximumFractionDigits: 0 });
}

export const GAME_LABEL: Record<string, string> = {
  holdem: "Hold'em",
  omaha: 'PLO',
  omaha5: 'PLO5',
  omaha6: 'PLO6',
  shortdeck: 'Short Deck',
  rush: 'Fast Fold',
  rushplo: 'Fast Fold PLO',
  aof: 'All-in or Fold',
  spingold: 'Jackpot SNG',
  battleroyale: 'Battle Royale',
  flipandgo: 'Quick Flip',
};

/** GET /api/tournaments/:id — the row plus its payout table (OpenPlayers rule). */
export interface TournamentDetail {
  satelliteSeatOutcome?: { status: string; target_tournament_id: string };
  envelopesRemaining?: number;
  highestRemaining?: number;
  tournament: any;
  prizePool: number;
  payouts: { place: number; amount: number; ticket?: string }[];
  settledAwards?: {id:number;nick:string;place:number|null;amount:number}[];
  placesPaid: number;
  bubble: number | null;
  finalBlinds?: Blinds | null;
  /** The one winner of a finished event; a satellite with several seats has none. */
  champion?: { id: number; nick: string };
  /** A repeated event that has reopened: who was paid the last time it finished, and the viewer's own place. */
  lastResult?: { finishedAt: number; entrants: number; players: { id: number | string; nick: string; rank: number | null; finish?: string; payout: number; ticket?: string; isBot: boolean }[] };
  playersLeft: number | null;
  breaks?: { onBreak: boolean; nextBreakAt: number | null; breakEndsAt: number | null };
  structure: BlindLevel[];
  lateReg: { full: boolean; minutes: number; endsAt: number | null; closesAtLevel: number | null; open: boolean };
  clock: (Blinds & { level: number; next: (Blinds & { level: number }) | null; levelEndsAt: number | null; pausedAt?: number; handsToNextLevel?: number; minutes: number }) | null;
  players: TournamentPlayer[];
  playersPage?: {total:number;matched:number;offset:number;limit:number;hasMore:boolean;snapshot:string};
  stacks: { starting: number; largest: number; average: number; smallest: number } | null;
  tables: { index: number; id: string; flipSession?: string; players: number; seats: number; largest: number; smallest: number }[];
  nextBreak?: { startAt: number; endAt: number; durationMs: number; active: boolean } | null;
  mysteryPool?: { remainingCount: number; drawnCount: number; totalCount: number; remainingPool: number; highestRemaining: number; topEnvelopes: number[]; tiers?: { value: number; left: number; total: number }[] } | null;
  handForHand?: boolean;
  /** Progressive knockout events: the largest bounty on a remaining player, and all bounty in play. */
  /** Fewest entries the event needs to start (an organizer satellite needs enough to fund a seat). */
  minPlayers?: number;
  bounties?: { highest: number; inPlay: number };
  handForHandReason?: 'bubble' | 'final_table' | null;
  deal?: { allowed: boolean; eligible: boolean; phase: string; optIns: number[]; accepts: number[]; needed: number; splits: { id: number; nick: string; stack: number; amount: number }[] | null; dealMade: boolean; acceptedAt: number | null } | null;
  shootoutRound?: number | null;
  fft?: { active: boolean; blindAdjustment?: { level: number; adjusted: boolean; direction: string; avgBb: number } | null; levelEveryHands?: number; chessClockMs?: number; seatPickActive?: boolean; pickQueue?: { id: number; nick: string; stack: number }[] } | null;
}
export interface Blinds { sb: number; bb: number; ante: number; anteMode?: string }
export interface BlindLevel extends Blinds { level: number; minutes: number; hands?: number }
export interface TournamentPlayer { flipStatus?: string; flightExits?: {flight:number;hand:number}[]; finished?: boolean; payout?: number; bounty?: number; rank: number | null; id: number; nick: string; stack: number; table: number | null; isBot: boolean; country: string }

export type PropBetType = 'last_longer' | 'bankroll' | 'elo';
export interface PropBetEntry { userId: number; nick: string; side: 'creator' | 'bettor'; stake: number; out: boolean }
export interface PropBet {
  id: number; type: PropBetType; status: 'open' | 'running' | 'settled' | 'refunded';
  creatorId: number; creatorNick: string; amount: number; maxBettors: number; bettors: number; players: number; pot: number;
  goal: number | null; target: number | null; progress: number | null;
  tournamentId: string | null; tournamentName: string | null; startAt: number; endAt: number | null;
  winnerId: number | null; winnerNick: string | null; entries?: PropBetEntry[];
}
export interface PropBetRule { minAmount: number; maxAmount: number; minBettors: number; maxBettors: number; minGoal?: number; maxGoal?: number; minLeadMs?: number }
export interface PropBetBoard {
  bets: PropBet[]; rules: Record<PropBetType, PropBetRule>;
  eligibleTournaments: { id: string; name: string; startAt: number; buyin: number }[]; elo: number | null;
}
export interface PropBetDraft {
  type: PropBetType; amount: number; maxBettors: number; tournamentId?: string; goal?: number; startAt?: number; endAt?: number;
}
