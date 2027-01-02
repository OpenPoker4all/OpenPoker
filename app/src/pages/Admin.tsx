import { RotationHealth } from '../components/tournaments/RotationHealth';
import { useI18n } from '../lib/i18n';
import { WorkspaceMark } from '../components/WorkspaceMark';
import { localDateTime } from '../lib/localDateTime';
import { playMoney, tournamentMoney } from '../lib/tournamentMoney';
import { walletAmount, walletName } from '../lib/timelineText';
import { fieldLabel, formTitle } from '../lib/adminForms';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, getToken, User, AdminUserStatus } from '../lib/api';
import { useApp } from '../lib/store';
import { ADMIN_PRIVATE_URL, isPrivateAdminRefusal } from '../lib/adminAccess';
import { sound } from '../lib/sound';
import { APP_BUILD, APP_VERSION, buildLabel } from '../lib/version';
import { PageShell } from '../components/PageShell';
import { Avatar } from '../components/Avatar';
import { AdminWaitlists } from '../components/AdminWaitlists';
import { AdminChatModeration } from '../components/AdminChatModeration';
import { AdminAuditLog } from '../components/AdminAuditLog';
import { AdminTransactions } from '../components/AdminTransactions';
import { AdminBackups } from '../components/admin/AdminBackups';
import { AdminReleases } from '../components/admin/AdminReleases';
import { AdminStuckFlows } from '../components/AdminStuckFlows';
import { AdminSupportRequests } from '../components/AdminSupportRequests';
import { AdminGrantDialog } from '../components/AdminGrantDialog';
import { AdminMarketplace } from '../components/AdminMarketplace';
import { AdminOrganizers } from '../components/AdminOrganizers';
import { AdminCreators } from '../components/AdminCreators';
import { AdminNervixPay } from '../components/AdminNervixPay';
import { AdminCasino } from '../components/AdminCasino';
import { AdminPlayerDrawer } from '../components/AdminPlayerDrawer';
import { FlipGoPrizeTablesEditor, validateFlipGoPrizeTables } from '../components/admin/FlipGoPrizeTablesEditor';
import { AdminCampaigns } from '../components/admin/AdminCampaigns';
import { AdminDailyClose } from '../components/admin/AdminDailyClose';
import { AdminFairPlay } from '../components/admin/AdminFairPlay';
import { SanctionDialog } from '../components/admin/SanctionDialog';
import { AdminAttentionBar } from '../components/admin/AdminAttentionBar';
import { AdminGameSettings } from '../components/admin/AdminGameSettings';
import { ConfirmLogin } from '../components/admin/ConfirmLogin';
import { AdminFind } from '../components/admin/AdminFind';
import { AdminHands } from '../components/admin/AdminHands';
import { AdminRecord, type RecordRef } from '../components/admin/AdminRecord';
import { HandEvidence } from '../components/admin/HandEvidence';
import { AdminReports } from '../components/admin/AdminReports';
import { AdminSharedSeats } from '../components/admin/AdminSharedSeats';
import { AdminUserEdit } from '../components/admin/AdminUserEdit';
import { MoreActions } from '../components/admin/MoreActions';
import { Pager } from '../components/admin/Pager';
import { StartupCardSeconds } from '../components/admin/StartupCardSeconds';
import '../admin-overview.css';
import '../admin-owner.css';
import '../admin-find.css';
import '../admin-login-style.css';
import { adminOwnerApi, type AdminAttention, fmtLocalDate } from '../lib/admin-owner-api';
import { adminControlApi, type NewCase } from '../lib/admin-control-api';
import { STAFF_ROLE_NAMES, adminSections, canHelp, pageOf, drawerSees } from '../lib/adminForms';
import { AdminAnalytics } from '../components/admin/AdminAnalytics';
import { AdminMessages } from '../components/admin/AdminMessages';
import { AdminTeam } from '../components/admin/AdminTeam';
import { StaffDialog } from '../components/admin/StaffDialog';
import { useTableLabels } from '../lib/useTableLabels';
import { appLocale } from '../lib/appLocale';
import { inAdminOrder } from '../lib/tournamentOrder';

const VersionsButton = ({ onClick }: { onClick: () => void }) => <div className="admin-versions-link"><button type="button" className="btn btn-ghost btn-sm" onClick={onClick}>Earlier versions</button></div>;

const NAV_GROUPS = [
  'Overview',
  'Ecosystem & Support',
  'Commerce & Payments',
  'Games & Floors',
  'Community & Content',
  'Safety & Recovery',
] as const;

const SECTIONS = [
  { key: 'dashboard', group: 'Overview', label: 'Dashboard', icon: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z' },
  { key: 'platform', group: 'Overview', label: 'Platform', icon: 'M3 4h18v13H3zM12 17v4M8 21h8' },
  { key: 'analytics', group: 'Overview', label: 'Analytics', icon: 'M4 20V10M10 20V4M16 20v-7M21 20H3' },
  { key: 'organizers', group: 'Ecosystem & Support', label: 'Organizers', icon: 'M3 10l9-6 9 6-9 6-9-6zM5 13v6l7 4 7-4v-6' },
  { key: 'creators', group: 'Ecosystem & Support', label: 'Creators', icon: 'M12 3l2.6 5.3L20 9l-4 3.9.9 5.5L12 15.8l-4.9 2.6.9-5.5L4 9l5.4-.7z' },
  { key: 'users', group: 'Ecosystem & Support', label: 'Users', icon: 'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20v-1a6 5 0 0 1 14 0v1M16 5a4 4 0 0 1 0 7m2 3q4 1 4 5' },
  { key: 'team', group: 'Ecosystem & Support', label: 'Team', icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-2a6 6 0 0 1 12 0v2M16 4a4 4 0 0 1 0 7m2 3a6 6 0 0 1 4 5v2' },
  { key: 'support', group: 'Ecosystem & Support', label: 'Support requests', icon: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5' },
  { key: 'reports', group: 'Ecosystem & Support', label: 'Player reports', icon: 'M5 21V3c6-4 9 5 15 1v10c-6 4-9-5-15-1' },
  { key: 'fairplay', group: 'Ecosystem & Support', label: 'Fair play', icon: 'M12 3v18M7 21h10M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z' },
  { key: 'chatmod', group: 'Ecosystem & Support', label: 'Chat moderation', icon: 'M3 4h18v13H9l-6 4zM7 9h10m-10 4h6' },
  { key: 'marketplace', group: 'Commerce & Payments', label: 'Marketplace', icon: 'M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0M5 13v7h14v-7' },
  { key: 'nervixpay', group: 'Commerce & Payments', label: 'NervixPay', icon: 'M3 7h18v10H3zM7 12h4m4 0h2' },
  { key: 'transactions', group: 'Commerce & Payments', label: 'Transactions', icon: 'M3 7h17m-4-4 4 4-4 4M21 17H4l4 4m-4-4 4-4' },
  { key: 'close', group: 'Commerce & Payments', label: 'Daily close', icon: 'M5 3h14v18H5zM8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h4' },
  { key: 'tables', group: 'Games & Floors', label: 'Cash tables', icon: 'M8 3h13v17H8zM5 6H3v16h11M14 8l3 4-3 4-3-4z' },
  { key: 'hands', group: 'Games & Floors', label: 'Hands', icon: 'M4 6h9v13H4zM9 6l2-3 8 3-4 12-2-.7' },
  { key: 'tournaments', group: 'Games & Floors', label: 'Tournaments', icon: 'M6 3h12v5a6 6 0 0 1-12 0zM6 5H2q0 7 5 7m11-7h4q0 7-5 7M12 14v6m-5 1h10' },
  { key: 'waitlists', group: 'Games & Floors', label: 'Wait lists', icon: 'M5 3h14M5 21h14M7 3v4l10 10v4M17 3v4L7 17v4' },
  { key: 'casino', group: 'Games & Floors', label: 'Casino', icon: 'M4 5h16v14H4zM8.5 9.5a.5.5 0 1 0 0 .01M15.5 9.5a.5.5 0 1 0 0 .01M12 12a.5.5 0 1 0 0 .01M8.5 14.5a.5.5 0 1 0 0 .01M15.5 14.5a.5.5 0 1 0 0 .01' },
  { key: 'settings', group: 'Games & Floors', label: 'Game settings', icon: 'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0' },
  { key: 'banners', group: 'Community & Content', label: 'Promotions', icon: 'M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9C-1 9 8-4 12 9c13 0 4-13 0 0' },
  { key: 'missions', group: 'Community & Content', label: 'Missions', icon: 'M8 5H4v16h16V5h-4M8 3h8v4H8zM8 14l3 3 5-6' },
  { key: 'branding', group: 'Community & Content', label: 'Branding', icon: 'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4M5 15l4 4' },
  { key: 'messages', group: 'Community & Content', label: 'Messages', icon: 'M3 5h18v14H3zM3 6l9 7 9-7' },
  { key: 'chat', group: 'Community & Content', label: 'Announcements', icon: 'M3 9h5l12-5v16L8 15H3zM8 9v6m-3 0 2 6h4l-2-5' },
  { key: 'stuck', group: 'Safety & Recovery', label: 'Stuck flows', icon: 'M12 3L2 21h20zM12 10v4m0 3v.2' },
  { key: 'snapshots', group: 'Safety & Recovery', label: 'Backups', icon: 'M3 6h18v15H3zM6 3h12M7 10h10v7H7z' },
  { key: 'releases', group: 'Safety & Recovery', label: 'Releases', icon: 'M12 3v12m-5-5 5 5 5-5M4 20h16' },
  { key: 'audit', group: 'Safety & Recovery', label: 'Audit log', icon: 'M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h5' },
];

function AreaIcon({ path }: { path: string }) {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={path} />
  </svg>;
}

const AREA_DESCRIPTIONS: Record<string, string> = {
  organizers: 'Support club owners, memberships, Cash Chips, subdomains and Sunday Crown.',
  creators: 'Support creators, NervixPay merchant IDs, plugin approvals and payouts.',
  marketplace: 'Manage the catalog, prices, requests, access and public listings.',
  nervixpay: 'Configure Marketplace merchant checkout, reconcile payments and review orders.',
  platform: 'Check server health, connections, active tables and capacity.',
  users: 'Manage accounts, roles, virtual balances and restrictions.',
  tables: 'Set up tables, virtual stakes and game variants.',
  hands: 'Find any recorded hand by player, table, tournament, date or pot.',
  tournaments: 'Manage events, blind structures and tournament progress.',
  waitlists: 'Review waiting players and reserved seats.',
  casino: 'Control house casino games, bet limits, slots, stuck rounds and Gamingo.',
  banners: 'Start promotions with a budget, dates and an audience, and see what they did.',
  branding: 'Update the OpenPlayers logo, images and visual identity.',
  analytics: 'See how many people play, how many are new, and how many come back.',
  messages: 'Write to many players at once, each in their own language, now or later.',
  team: 'See who helps run OpenPlayers, what they may do, and when their access ends.',
  support: 'Answer what players send from Help & Support; replies arrive in their Messages.',
  reports: 'Review player reports and track resolutions.',
  fairplay: 'Look at signals from the hands, keep cases, and answer appeals.',
  chatmod: 'Moderate table chat.',
  missions: 'Set up missions and virtual chip rewards.',
  settings: 'Configure game options and platform settings.',
  snapshots: 'See every backup, test a restore and restore saved data.',
  releases: 'See what each release changed and go back one.',
  stuck: 'Find stalled Spin and Cash Chip sessions and see how to resolve them.',
  close: 'See that every day balances, and approve large amounts.',
  transactions: 'Review changes to virtual balances.',
  audit: 'See who changed what and when.',
  chat: 'Send announcements to the OpenPlayers community.',
};

function sectionFromRoute(route: string): string {
  const value = new URLSearchParams(route.split('?')[1] || '').get('section');
  return SECTIONS.some((item) => item.key === value) ? value! : 'dashboard';
}

const USER_STATUSES: { value: AdminUserStatus; label: string }[] = [
  { value: 'all', label: 'All users' },
  { value: 'active', label: 'Active' },
  { value: 'organizer', label: 'Organizers' },
  { value: 'creator', label: 'Creators' },
  { value: 'admin', label: 'Admins' },
  { value: 'staff', label: 'Staff' },
  { value: 'banned', label: 'Banned' },
  { value: 'muted', label: 'Chat muted' },
];
const USER_PAGE_SIZES = [25, 50, 100];
const USER_SEARCH_DEBOUNCE_MS = 250;
const FLOOR_PAGE_SIZE = 25;
const ATTENTION_REFRESH_MS = 30_000;
const LIVE_PREVIEW = 5;
const RECENT_TRANSACTIONS = 8;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label><span className="admin-label">{label}</span>{children}</label>;
}

/** The console section whose open form a record belongs to. */
const sectionOf = (kind: string) => (kind === 'campaign' ? 'banners' : kind);

export function Admin() {
  const { t } = useI18n();
  const { user, toast, meta, brand, refreshBrand, refreshUser, route, navigate } = useApp();
  const isAdmin = !!user?.is_admin;
  // null: an administrator, who has every area. Staff see only the areas the server lets them use.
  const allowed = adminSections(user);
  const hasConsole = allowed === null || allowed.length > 0;
  const areas = allowed ? SECTIONS.filter((item) => allowed.includes(item.key)) : SECTIONS;
  const [requested, setSection] = useState(() => sectionFromRoute(route));
  const section = !allowed || allowed.includes(requested) ? requested : allowed[0];
  const root = useRef<HTMLDivElement>(null);
  const [marketplaceDirty, setMarketplaceDirty] = useState(false);
  const [areaQuery, setAreaQuery] = useState('');
  const [readErrors, setReadErrors] = useState<Record<string, string>>({});
  const readTurns = useRef<Record<string, number>>({});
  const [platformAt, setPlatformAt] = useState('');
  const [receipt, setReceipt] = useState('');
  // Admin answered that it opens only through the private operator connection.
  const [privateOnly, setPrivateOnly] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const liveTables = readErrors.Statistics ? null : stats?.live;
  const [platform, setPlatform] = useState<any>(null);
  const [tables, setTables] = useState<any[]>([]);
  const [paidFlipEnabled,setPaidFlipEnabled]=useState(false);
  const [tourneys, setTourneys] = useState<any[]>([]);
  const [missions, setMissions] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [handView, setHandView] = useState<any>(null);
  const [record, setRecord] = useState<RecordRef | null>(null);
  const [sectionDirty, setFormDirty] = useState(false); // Unsaved edits in the settings, casino or promotion form.
  const [settingsShown, setSettingsShown] = useState(0); // A version put back is loaded into the open form.
  const [q, setQ] = useState('');
  const [userStatus, setUserStatus] = useState<AdminUserStatus>('all');
  const [userLimit, setUserLimit] = useState(50);
  const [userOffset, setUserOffset] = useState(0);
  const userKey = JSON.stringify([q, userStatus, userLimit, userOffset]);
  const [result, setResult] = useState<{ key: string; users: User[]; total: number } | null>(null);
  const currentPage = result?.key === userKey ? result : null;
  const users = currentPage?.users ?? [];
  const userTotal = currentPage?.total ?? 0;
  const [userError, setUserError] = useState('');
  const [activeAdmins, setActiveAdmins] = useState(0);
  const usersRequest = useRef(0);
  const currentUserKey = useRef(userKey);
  const [editing, setEditing] = useState<any>(null);
  const [local, setLocal] = useState<any>({});
  const guaranteeLocked = !!editing?.guaranteeLocked;
  const [initialDraft, setInitialDraft] = useState('');
  const startDraft = (value: object) => {
    setInitialDraft(JSON.stringify(value));
    setLocal(value);
  };
  const draftDirty = editing && editing.kind !== 'tourneyAudit' && JSON.stringify(local) !== initialDraft;
  // Without a name the server would show players its own placeholder.
  const isUnnamed = Boolean(editing) && ['table', 'tourney', 'mission'].includes(editing.kind)
    && !String((editing.kind === 'mission' ? local.title : local.name) ?? '').trim();
  const formDirty = sectionDirty || draftDirty;
  const closeDraft = () => {
    if (!draftDirty || window.confirm(t('Leave without saving your changes?'))) setEditing(null);
  };
  const [notice, setNotice] = useState('');
  const [provision, setProvision] = useState({ role: 'organizer', login: '', nick: '', password: '', description: '', entryFee: '0.00', nervixpayMerchantId: '' });
  const [provisionBusy, setProvisionBusy] = useState(false);
  const [attention, setAttention] = useState<AdminAttention | null>(null);
  // The waiting count comes from the dashboard load and from the Support requests pane, whichever is newer.
  // Each load takes a turn when it starts; a load that started earlier never replaces a newer one's count.
  const supportTurn = useRef(0);
  const [supportCount, setSupportCount] = useState<{ count: number | null; turn: number } | null>(null);
  const claimSupportTurn = useCallback(() => ++supportTurn.current, []);
  const reportSupportCount = useCallback((count: number | null, turn: number) =>
    setSupportCount((current) => (current && current.turn > turn ? current : { count, turn })), []);
  // "?" is a count that could not be read.
  const supportWaiting = supportCount ? supportCount.count ?? '?' : 0;
  const [attentionFailed, setAttentionFailed] = useState(false);
  const [banning, setBanning] = useState<User | null>(null);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [staffing, setStaffing] = useState<User | null>(null);
  const [showAllLive, setShowAllLive] = useState(false);
  const [tableOffset, setTableOffset] = useState(0);
  const [tourneyOffset, setTourneyOffset] = useState(0);
  const [playerDrawerId, setPlayerDrawerId] = useState<number | null>(null);
  const [tableQuery, setTableQuery] = useState('');
  const [tableScope, setTableScope] = useState<'all' | 'public' | 'private' | 'chip' | 'live'>('all');
  const [tableGame, setTableGame] = useState('all');
  const [liveTableModal, setLiveTableModal] = useState<any | null>(null);
  const [liveTableReason, setLiveTableReason] = useState('');
  const [liveTableNotice, setLiveTableNotice] = useState('');
  const [tourneyQuery, setTourneyQuery] = useState('');
  const [tourneyStatus, setTourneyStatus] = useState('all');
  const [tourneyScope, setTourneyScope] = useState<'all' | 'public' | 'private' | 'chip'>('all');
  const [tourneyControlModal, setTourneyControlModal] = useState<any | null>(null);
  const [tourneyPauseReason, setTourneyPauseReason] = useState('');
  const [tourneyNotice, setTourneyNotice] = useState('');
  const [tourneyUnregReason, setTourneyUnregReason] = useState('');
  const [sundayCrown, setSundayCrown] = useState<{ series: any[]; events: any[] } | null>(null);
  const [showSundayCrown, setShowSundayCrown] = useState(false);
  const [opsBusy, setOpsBusy] = useState(false);

  useTableLabels(root, hasConsole && !privateOnly);

  useEffect(() => {
    setSection(sectionFromRoute(route));
    setReceipt('');
    setEditing(null);
    setLocal({});
  }, [route]);

  useEffect(() => {
    const beforeNavigate = (event: Event) => {
      const target = (event as CustomEvent<{ to: string }>).detail?.to;
      if (formDirty && target !== route && !window.confirm(t('Leave without saving your changes?'))) { event.preventDefault(); return; }
      if (!marketplaceDirty || section !== 'marketplace' || target === '/admin?section=marketplace') return;
      if (!window.confirm(t('You have unsaved Marketplace changes. Leave this section?'))) event.preventDefault();
    };
    window.addEventListener('dangg:before-navigate', beforeNavigate);
    return () => window.removeEventListener('dangg:before-navigate', beforeNavigate);
  }, [marketplaceDirty, formDirty, section, route, t]);
  useEffect(() => { setFormDirty(false); }, [section]); // The form went with its section.
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => { // A new section opens at its top, with its own button in view.
    main.current?.scrollTo({ top: 0 });
    root.current?.querySelector('.admin-nav [aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [section]);
  useEffect(() => {
    if (!formDirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [formDirty]);

  const query = areaQuery.trim().toLocaleLowerCase(appLocale());
  const visibleAreas = areas.filter((item) => {
    if (item.key === 'dashboard' || !query) return false;
    const terms = [item.label, t(item.label), t(AREA_DESCRIPTIONS[item.key] || '')];
    return terms.some((term) => term.toLocaleLowerCase(appLocale()).includes(query));
  });
  const openSection = (key: string) => {
    navigate(`/admin?section=${encodeURIComponent(key)}`);
  };

  const fmtUptime = (seconds?: number) => {
    if (seconds == null) return '—';
    const s = Math.max(0, Math.floor(seconds));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    return `${m}m ${s % 60}s`;
  };
  const fmtBytes = (bytes?: number | null) => {
    if (bytes == null) return '—';
    if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`;
    if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
    return `${Math.max(0, Math.round(bytes))} B`;
  };
  const fmtSnapshotAt = (at?: string | null) => {
    if (!at) return '—';
    const d = new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? at : d.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };
  const count = (n?: number | null) => (n == null ? '—' : n.toLocaleString(appLocale()));
  const fmtEta = (ms?: number | null) => {
    if (ms == null) return '—';
    if (ms >= 60000) return `${Math.round(ms / 60000)} min`;
    return `${Math.max(0, Math.ceil(ms / 1000))} s`;
  };
  const downloadPlatform = () => {
    if (!platform) return;
    const blob = new Blob([JSON.stringify(platform, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openplayers-platform-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  // One page of users for the current search, status and page; stale responses are ignored.
  const loadUsers = async () => {
    if (userKey !== currentUserKey.current || !hasConsole || (allowed && !allowed.includes('users'))) return;
    const requestId = ++usersRequest.current;
    setUserError('');
    try {
      const page = await api.admin.users({ q, status: userStatus, limit: userLimit, offset: userOffset });
      if (requestId !== usersRequest.current) return;
      // A ban or mute can shrink the filtered set under the current page; step back to the last page.
      if (page.users.length === 0 && userOffset > 0 && page.total > 0) {
        setUserOffset(Math.floor((page.total - 1) / userLimit) * userLimit);
        return;
      }
      setResult({ key: userKey, users: page.users, total: page.total }); setActiveAdmins(page.activeAdmins);
    } catch (e: any) {
      if (isPrivateAdminRefusal(e)) { setPrivateOnly(true); return; }
      if (requestId === usersRequest.current) {
        setResult(null);
        setUserError(e.message);
      }
    }
  };

  // A failed queue keeps its last counts and says so; it never looks like nothing is waiting.
  const attentionTurn = useRef(0);
  const loadAttention = async () => {
    const load = attentionTurn.current += 1; // A slower, older answer must not replace a newer one.
    const turn = claimSupportTurn();
    try {
      const attn = await adminOwnerApi.attention();
      if (load !== attentionTurn.current) return;
      setAttention(attn); setAttentionFailed(false);
      reportSupportCount(attn.openSupportRequests, turn);
    } catch (e: any) {
      if (isPrivateAdminRefusal(e)) { setPrivateOnly(true); return; }
      if (load === attentionTurn.current) setAttentionFailed(true);
    }
  };

  // Failed reads never reject a completed write. Only the newest read for each panel wins.
  const read = async <T,>(name: string, fetchData: () => Promise<T>, apply: (data: T) => void) => {
    const turn = (readTurns.current[name] ?? 0) + 1;
    readTurns.current[name] = turn;
    try {
      const data = await fetchData();
      if (turn !== readTurns.current[name]) return false;
      apply(data);
      setReadErrors(prev => ({ ...prev, [name]: '' }));
      return true;
    } catch (error: any) {
      if (turn !== readTurns.current[name]) return false;
      if (isPrivateAdminRefusal(error)) setPrivateOnly(true);
      else setReadErrors(prev => ({ ...prev, [name]: error.message || 'Refresh failed' }));
      return false;
    }
  };
  const refreshPlatform = () => read('Platform', api.admin.platform, data => {
    setPlatform(data);
    setPlatformAt(new Date().toISOString());
  });
  const refreshCrown = () => read('Sunday Crown', adminOwnerApi.sundayCrownOverview, setSundayCrown);
  const panels = {
    Statistics: () => read('Statistics', api.admin.stats, setStats),
    Platform: refreshPlatform,
    Tables: () => read('Tables', api.admin.tables, data => setTables(data.tables)),
    Tournaments: () => read('Tournaments', api.admin.tournaments, data => {
      setTourneys(inAdminOrder(data.tournaments));
      setPaidFlipEnabled(Boolean(data.paidFlipEnabled));
    }),
    Missions: () => read('Missions', api.admin.missions, data => setMissions(data.missions)),
    Transactions: () => read('Transactions', () => api.admin.transactions({ limit: RECENT_TRANSACTIONS }), data => setTransactions(data.transactions)),
  };
  const loadCore = async () => {
    if (!hasConsole) return;
    const loads = Object.entries(panels).filter(([name]) => !allowed ||
      (name === 'Platform' && allowed.includes('platform')) ||
      (name === 'Tournaments' && allowed.includes('tournaments')));
    await Promise.all([loadAttention(), ...loads.map(([, load]) => load())]);
  };

  const loadAll = async () => { await Promise.all([loadCore(), loadUsers()]); };

  useEffect(() => { loadCore(); }, [isAdmin, hasConsole]);

  useEffect(() => {
    if (section !== 'tournaments' || !isAdmin) return;
    setSundayCrown(null);
    void refreshCrown();
  }, [section, isAdmin]);

  // The waiting list keeps itself up to date while someone is looking at it.
  useEffect(() => {
    if (section !== 'dashboard' || !isAdmin) return;
    const refresh = () => { if (!document.hidden) void loadAttention(); };
    const timer = window.setInterval(refresh, ATTENTION_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [section, isAdmin]);

  useEffect(() => {
    if (section !== 'platform') return;
    const refresh = () => { if (!document.hidden) void refreshPlatform(); };
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [section, isAdmin]);

  useLayoutEffect(() => {
    currentUserKey.current = userKey;
    usersRequest.current++;
    setResult(null);
    setUserError('');
    const timer = window.setTimeout(() => { loadUsers(); }, USER_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [hasConsole, userKey]);

  const openHand = useCallback(async (id: string) => {
    try { setHandView((await api.admin.hand(id)).hand); }
    catch (e: any) { toast({ kind: 'error', title: 'Hand unavailable', body: e?.message }); }
  }, [toast]);
  /** One window at a time, so a person opened from a record is not hidden behind it. */
  const openPlayer = useCallback((id: number) => { setRecord(null); setHandView(null); setPlayerDrawerId(id); }, []);

  // One change at a time: a second click before the first answer would send it again, and create a second table, event or mission.
  const sending = useRef(false);
  const [isSending, setIsSending] = useState(false);
  const once = async (work: () => Promise<unknown>) => {
    if (sending.current) return;
    sending.current = true; setIsSending(true);
    try { await work(); } finally { sending.current = false; setIsSending(false); }
  };

  /** Runs one admin action and reloads; a refusal is always shown. */
  const attempt = async (title: string, work: () => Promise<unknown>) => {
    if (sending.current) return;
    await once(async () => {
      try { await work(); toast({ kind: 'success', title }); }
      catch (e: any) { toast({ kind: 'error', title: 'Failed', body: e.message }); }
    });
    await loadAll();
  };

  // Mirrors the server's last-admin guard (active = admin and not banned) so the button is never offered.
  // The count comes from the server because the table only holds one page.
  const isLastAdmin = (u: User) => u.is_admin && !u.banned && activeAdmins <= 1;
  const userPageEnd = Math.min(userOffset + users.length, userTotal);

  const toggleAdmin = async (u: User) => {
    const grant = !u.is_admin;
    const self = u.id === user?.id;
    const prompt = grant
      ? `Make ${u.nick} (${u.login}) an admin? They will get full access to this console.`
      : `Revoke admin from ${u.nick} (${u.login})?${self ? ' You will lose access to this console.' : ''}`;
    if (!confirm(prompt)) return;
    try {
      await api.admin.userAction(u.id, { action: 'set_admin', admin: grant });
      sound.play('click');
      toast({ kind: 'success', title: grant ? 'Admin granted' : 'Admin revoked', body: u.nick });
      if (self && !grant) { await refreshUser(); return; }
      await loadAll();
    } catch (e: any) { toast({ kind: 'error', title: 'Failed', body: e.message }); }
  };

  /** Opens a fair play case and shows it. */
  const isOpeningCase = useRef(false);
  const openCase = async (body: NewCase) => {
    if (isOpeningCase.current) return; // A second click must not open a second case.
    isOpeningCase.current = true;
    try { navigate(`/admin?section=fairplay&case=${(await adminControlApi.openCase(body)).id}`); }
    catch (e: any) { toast({ kind: 'error', title: 'Failed', body: e.message }); }
    finally { isOpeningCase.current = false; }
  };

  // The server soft-deletes: seats are cashed out, sessions revoked, the login and nick are
  // replaced and the account stays banned, so the ledger keeps its history. Admins and your own
  // account are never offered; typing the login guards against a mis-click on the wrong row.
  const canDeleteUser = (u: User) => u.id !== user?.id && !u.is_admin && !String(u.login).startsWith('deleted:');
  const deleteUser = async (u: User) => {
    const typed = window.prompt(`Delete ${u.nick} (${u.login})? They are cashed out of every table, signed out and anonymised. This cannot be undone.\n\nType the login to confirm:`);
    if (typed == null) return;
    if (typed.trim() !== u.login) { toast({ kind: 'error', title: 'Not deleted', body: 'The login did not match.' }); return; }
    try {
      await api.admin.userAction(u.id, { action: 'delete' });
      sound.play('click');
      toast({ kind: 'success', title: 'User deleted', body: u.nick });
      await loadAll();
    } catch (e: any) { toast({ kind: 'error', title: 'Failed', body: e.message }); }
  };

  // Play Money events can be cancelled at any stage; a Cash Chip event only before it starts
  // (the server refunds its tickets through the organizer ledger).
  const canCancelTournament = (t: any) => t.chip_economy ? t.status === 'registering' : t.status !== 'completed' && t.status !== 'cancelled';
  const cancelTournament = async (t: any) => {
    if (!window.confirm(`Cancel "${t.name}" and refund every entry? A hand in play is void and refunded. This cannot be undone.`)) return;
    try {
      await api.admin.cancelTournament(t.id, t.start_at, t.run_id);
      sound.play('click');
      toast({ kind: 'success', title: 'Tournament cancelled', body: `${t.name}: entries refunded` });
      await loadAll();
    } catch (e: any) {
      toast({ kind: 'error', title: 'Cancel failed', body: e.message });
      // The event restarted since this list was loaded: show it as it is now before anything is cancelled.
      if (e.code === 'event_changed') await loadAll().catch((reloadError: any) => toast({ kind: 'error', title: 'Reload failed', body: reloadError.message }));
    }
  };

  const saveTable = async () => {
    try { await api.admin.saveTable(local); setEditing(null); setLocal({}); await loadAll(); toast({ kind: 'success', title: 'Table saved' }); }
    catch (e: any) { toast({ kind: 'error', title: 'Failed', body: e.message }); }
  };
  const saveTourney = async () => {
    try {
      const tables = local.preset === 'play_flip_go' ? (local.go_prize_tables || []) : [];
      const errors = validateFlipGoPrizeTables(tables);
      if (errors.length) { toast({ kind: 'error', title: 'Invalid prize tables', body: errors[0] }); return; }
      const { go_prize_tables: _draftPrizeTables, ...fields } = local;
      const body = { ...fields, start_at: new Date(local.start_at).toISOString(), ...(tables.length ? { go_prize_tables: { version: 1, tables } } : {}) };
      await api.admin.saveTournament(body); setEditing(null); setLocal({}); await loadAll(); toast({ kind: 'success', title: 'Tournament saved' });
    }
    catch (e: any) { toast({ kind: 'error', title: 'Failed', body: e.message }); }
  };
  const bindSatelliteTarget = async () => {
    const target = local.target_tournament_id || null;
    try { await api.admin.bindSatelliteTarget(local.source_id, target); setEditing(null); setLocal({}); await loadAll(); toast({ kind: 'success', title: target ? 'Satellite target bound' : 'Satellite target cleared' }); }
    catch (e: any) { toast({ kind: 'error', title: 'Target binding failed', body: e.message }); }
  };
  const saveMission = async () => {
    try { await api.admin.saveMission(local); setEditing(null); setLocal({}); await loadAll(); toast({ kind: 'success', title: 'Mission saved' }); }
    catch (e: any) { toast({ kind: 'error', title: 'Failed', body: e.message }); }
  };
  const openLiveTableControl = async (tableId: string) => {
    setOpsBusy(true);
    try {
      const next = await adminOwnerApi.tableLive(tableId);
      setLiveTableReason('');
      setLiveTableNotice('');
      setLiveTableModal(next);
    } catch (e: any) {
      toast({ kind: 'error', title: 'Live table inspect failed', body: e?.message });
    } finally {
      setOpsBusy(false);
    }
  };

  const refreshControl = async () => {
    const id = tourneyControlModal.tournament.id;
    await read('Tournament control', () => adminOwnerApi.tournamentControl(id), data => {
      setTourneyControlModal((current: any) => current?.tournament.id === id ? data : current);
    });
  };

  const openTourneyControl = async (id: string) => {
    // A previous dialog's pending retry must not mark this tournament stale.
    readTurns.current['Tournament control'] = (readTurns.current['Tournament control'] ?? 0) + 1;
    setOpsBusy(true);
    try {
      const next = await adminOwnerApi.tournamentControl(id);
      setTourneyPauseReason('');
      setTourneyNotice('');
      setTourneyUnregReason('');
      setTourneyControlModal(next);
      setReadErrors(prev => ({ ...prev, 'Tournament control': '' }));
    } catch (e: any) {
      toast({ kind: 'error', title: 'Tournament control failed', body: e?.message });
    } finally {
      setOpsBusy(false);
    }
  };

  // Owner grants open a dialog that asks for a reason; the dialog owns the idempotency key.
  const [grant, setGrant] = useState<{ user: User; amount: number } | null>(null);
  const quickCredit = (u: User, amount: number) => setGrant({ user: u, amount });
  const grantDone = async () => {
    setGrant(null);
    sound.play('click');
    await loadAll();
    toast({ kind: 'success', title: 'User updated' });
  };

  if (privateOnly) {
    const club = user?.clubs?.[0];
    return (
      <PageShell activeTop="account">
        <div className="page">
          <h1 className="page-title">Admin OpenPlayers</h1>
          <p className="page-sub">Admin opens only through your private operator connection.</p>
          <div className="card admin-private-only" role="status" style={{ maxWidth: 620 }}>
            <p style={{ color: '#ddd' }}>Your account is an administrator. For security, this public site never serves admin tools.</p>
            <ol style={{ color: '#ddd', paddingLeft: 20, lineHeight: 1.6 }}>
              <li>On your Mac, run <code>./deploy/open-admin-tunnel.sh &lt;server&gt;</code> and keep it running.</li>
              <li>Open <a href={ADMIN_PRIVATE_URL} target="_blank" rel="noreferrer">{ADMIN_PRIVATE_URL}</a> in your browser.</li>
              <li>Choose the <b>DanGG Operator Admin</b> certificate, then log in.</li>
            </ol>
            {club && (
              <button className="btn btn-ghost" onClick={() => navigate(`/c/${club.slug}`)}>Open {club.name}</button>
            )}
            <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => navigate('/')}>Back to the lobby</button>
          </div>
        </div>
      </PageShell>
    );
  }

  if (!hasConsole) {
    return (
      <PageShell activeTop="account">
        <div className="page">
          <h1 className="page-title">OpenPlayers administration</h1>
          <p className="page-sub">Only administrators can access this area.</p>
          <div className="card" style={{ maxWidth: 560 }}>
            <p style={{ color: '#ddd' }}>Sign in with your administrator account through the private OpenPlayers connection.</p>
            <button className="btn btn-red" style={{ marginTop: 12 }} onClick={() => navigate('/login')}>Sign in</button>
            <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => navigate('/marketplace')}>Open Marketplace</button>
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell activeTop="account">
      <div className="admin-root" ref={root}>
      <div className="admin-shell">
        <label className="admin-mobile-picker">
          <WorkspaceMark name="admin" />
          <select aria-label="Admin section" value={section} onChange={(event) => openSection(event.target.value)}>
            {areas.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </label>
        <nav className="admin-nav">
          <div className="brand"><WorkspaceMark name="admin" />OpenPlayers<small>ADMINISTRATION</small></div>
          {NAV_GROUPS.filter((grp) => areas.some((item) => item.group === grp)).map((grp) => (
            <React.Fragment key={grp}>
              <div className="admin-nav-group">{grp}</div>
              {areas.filter((s) => s.group === grp).map((s) => (
                <button key={s.key} aria-current={section === s.key ? 'page' : undefined} className={section === s.key ? 'on' : ''} onClick={() => openSection(s.key)}>
                  <AreaIcon path={s.icon} />{s.label}
                </button>
              ))}
            </React.Fragment>
          ))}
          <div style={{ flex: 1 }} />
          <div className="admin-version">v{APP_VERSION} · {buildLabel(APP_BUILD)}<br />{meta.online.toLocaleString(appLocale())} online</div>
        </nav>
        <div className="admin-main" ref={main}>
          {receipt && ['platform', 'tournaments'].includes(section) && <div role="status">{receipt}</div>}
          {Object.entries({ ...panels, 'Sunday Crown': refreshCrown }).map(([name, retry]) =>
            readErrors[name] && (name !== 'Sunday Crown' || section === 'tournaments') &&
              <div key={name} data-admin-error={name} className="admin-access-error" role="alert">
                <strong>{name} {name === 'Platform' && platform ? 'stale' : 'unavailable'}</strong> {readErrors[name]}
                <button className="btn btn-ghost btn-sm" onClick={() => void retry()}>Retry</button>
              </div>)}
          {isAdmin && <AdminFind onPlayer={openPlayer} onHand={openHand} onRecord={(kind, id, name) => setRecord({ kind, id, name })} />}
          {section === 'marketplace' && <AdminMarketplace onDirtyChange={setMarketplaceDirty} onOpenNervixPay={() => openSection('nervixpay')} />}
          {section === 'organizers' && <AdminOrganizers onSelectUser={(uid) => setPlayerDrawerId(uid)} />}
          {section === 'creators' && <AdminCreators onSelectUser={(uid) => setPlayerDrawerId(uid)} />}
          {section === 'nervixpay' && <AdminNervixPay onOpenMarketplace={() => openSection('marketplace')} />}
          {section === 'casino' && <><VersionsButton onClick={() => setRecord({ kind: 'casino', id: '' })} /><AdminCasino key={settingsShown} onDirtyChange={setFormDirty} /></>}
          {(section === 'dashboard' || section === 'tournaments') && <RotationHealth />}
          {section === 'dashboard' && (
            <>
              {attentionFailed && <div className="own-notice err" role="alert">The waiting queue could not be loaded{attention ? ', so these counts may be old' : ''}. <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadAttention()}>Retry</button></div>}
              {attention && (
                <AdminAttentionBar attention={attention} onOpen={openSection}>
                  <button type="button" className={`admin-attn-pill${supportWaiting === 0 ? '' : ' is-alert'}`} onClick={() => openSection('support')}>
                    <b>{supportWaiting}</b> Support requests
                  </button>
                </AdminAttentionBar>
              )}
              <section className="admin-owner-overview" aria-labelledby="admin-owner-title">
                <div className="admin-owner-heading"><div><span className="admin-owner-eyebrow">OPENPLAYERS CONTROL CENTER</span><h1 id="admin-owner-title">Your platform at a glance</h1><p>Manage games, community, content and Marketplace services.</p></div><a className="admin-public-link" href="/marketplace" target="_blank" rel="noopener noreferrer">View Marketplace ↗</a></div>
                <label className="admin-area-search"><span>Search admin areas</span><input value={areaQuery} onChange={(event) => setAreaQuery(event.target.value)} placeholder="Tables, users, branding…" type="search" /></label>
                {query && !visibleAreas.length && <p role="status">No matching areas. Try another search.</p>}
                {query && <div className="admin-area-grid">
                  {visibleAreas.map((item) => <button type="button" key={item.key} className={'admin-area-card' + (item.key === 'marketplace' ? ' is-featured' : '')} onClick={() => openSection(item.key)}><span className="admin-area-icon" aria-hidden="true"><AreaIcon path={item.icon} /></span><strong>{item.label}</strong><span>{AREA_DESCRIPTIONS[item.key]}</span><small>Open →</small></button>)}
                </div>}
              </section>
              <div className="between">
                <h2 className="admin-title" style={{ margin: 0 }}>Dashboard</h2>
                <div className="row">
                  {['users', 'transactions', 'hands', 'tournaments'].map((k) => (
                    <button key={k} className="btn btn-ghost btn-sm" onClick={async () => { try { await api.admin.exportCsv(k); toast({ kind: 'success', title: 'Export ready', body: `${k}.csv` }); } catch (e: any) { toast({ kind: 'error', title: 'Export failed', body: e.message }); } }}>⤓ {k}</button>
                  ))}
                  <button className="btn btn-ghost btn-sm" onClick={async () => { try { const name = await api.admin.backup(); toast({ kind: 'success', title: 'Backup downloaded', body: name }); } catch (e: any) { toast({ kind: 'error', title: 'Backup failed', body: e.message }); } }}>⤓ Download backup</button>
                </div>
              </div>
              <div className="stat-grid">
                <div className="stat"><span>Users</span><b>{count(stats?.users)}</b></div>
                <div className="stat"><span>Hands played</span><b>{count(stats?.hands)}</b></div>
                <div className="stat"><span>Cash tables</span><b>{count(stats?.tables)}</b></div>
                <div className="stat"><span>Tournaments</span><b>{count(stats?.tourneys)}</b></div>
                <div className="stat"><span>Play Money made for bots</span><b>{playMoney(stats?.mint_bot || 0)}</b></div>
                <div className="stat"><span>Play Money made for Spin prizes</span><b>{playMoney(stats?.mint_spin || 0)}</b></div>
              </div>
              <div className="grid g2">
                <div className="admin-card">
                  <div className="panel-title">Live tables <small>{liveTables ? liveTables.length + ' running' : 'Live status unavailable'}</small></div>
                  {(liveTables || []).slice(0, showAllLive ? undefined : LIVE_PREVIEW).map((l: any) => (
                    <div key={l.id} className="between" style={{ padding: '6px 0', borderBottom: '1px solid #23252b' }}>
                      <div>
                        <b style={{ color: '#e8e8ee' }}>{l.name}</b>
                        <div className="muted small">{l.players} seated · hand #{l.hand} · {l.street}</div>
                      </div>
                      <button className="btn btn-ghost btn-sm" disabled={isSending} onClick={() => void once(async () => {
                        if (!window.confirm(`Close "${l.name}" and cash out every player?`)) return;
                        try {
                          await api.admin.closeLiveTable(l.id);
                          await loadAll(); toast({ kind: 'info', title: 'Table closed', body: l.name });
                        } catch (e: any) { toast({ kind: 'error', title: 'Close failed', body: e.message }); }
                      })}>Close</button>
                    </div>
                  ))}
                  {(liveTables?.length ?? 0) > LIVE_PREVIEW && <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setShowAllLive((v) => !v)}>{showAllLive ? 'Show fewer' : `Show all ${stats.live.length}`}</button>}
                  {liveTables?.length === 0 && <div className="muted small">No live tables right now. Join one from the lobby.</div>}
                </div>
                <div className="admin-card">
                  <div className="panel-title">House status</div>
                  <div className="kv"><span>Bad beat jackpot</span><b className="gold">{playMoney(stats?.jackpot || 0)}</b></div>
                  <div className="kv"><span>Total turnover</span><b>{playMoney(stats?.turnover || 0)}</b></div>
                  <div className="kv"><span>Online players</span><b>{stats?.online?.toLocaleString(appLocale())}</b></div>
                  <div className="kv"><span>Server</span><b>{readErrors.Platform ? 'Connection unavailable' : platform ? 'Connected' : 'Loading…'}</b></div>
                  <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={loadAll}>Refresh</button>
                </div>
              </div>
              <div className="admin-card" style={{ marginTop: 12, padding: 0 }}>
                <div style={{ padding: '10px 14px' }} className="panel-title">Recent transactions</div>
                <table className="admin-table">
                  <thead><tr><th>#</th><th>Player</th><th>Type</th><th>Amount</th><th>When</th></tr></thead>
                  <tbody>
                    {transactions.map((t: any) => (
                      <tr key={t.id}><td>{t.id}</td><td>{t.nick || t.login || t.user_id}</td><td style={{ textTransform: 'capitalize' }}>{t.kind.replace(/_/g, ' ')}</td>
                        <td style={{ color: t.amount >= 0 ? '#7fe0a0' : '#ff9a9a' }}>{walletAmount(t.currency, t.amount)} {walletName(t.currency)}</td><td className="muted">{t.created_at}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {section === 'platform' && (
            <>
              <div className="between">
                <div>
                  <h2 className="admin-title" style={{ margin: 0 }}>Platform</h2>
                  <div className="muted small">Server process, tournament rooms and live connections · refreshes every 10 s{platformAt && <> · Last updated {fmtSnapshotAt(platformAt)}</>}</div>
                </div>
                <div className="row">
                  <button className="btn btn-ghost btn-sm" onClick={() => {
                    void refreshPlatform().then(ok => { if (ok) toast({ kind: 'success', title: 'Platform refreshed' }); });
                  }}>Refresh</button>
                  {isAdmin && <button className="btn btn-ghost btn-sm" disabled={!platform || !!readErrors.Platform} onClick={async () => {
                    try {
                      const result = await api.admin.snapshotAllTournaments();
                      setReceipt(`Recovery snapshots · ${result.saved} saved · ${result.skipped} skipped`);
                      toast({ kind: result.saved ? 'success' : 'info', title: 'Recovery snapshots', body: `${result.saved} saved · ${result.skipped} skipped (hand in progress)` });
                      await refreshPlatform();
                    } catch (e: any) { toast({ kind: 'error', title: 'Snapshot failed', body: e.message }); }
                  }}>Snapshot all</button>}
                  <button className="btn btn-ghost btn-sm" disabled={!platform || !!readErrors.Platform} onClick={downloadPlatform}>⤓ JSON</button>
                </div>
              </div>
              {!platform && !readErrors.Platform && <div className="muted small" style={{ marginTop: 16 }}>Loading platform…</div>}
              {platform && (
                <>
                  <div className="stat-grid">
                    <div className="stat"><span>Uptime</span><b>{fmtUptime(platform.server?.uptimeSec)}</b></div>
                    <div className="stat"><span>Memory</span><b>{fmtBytes(platform.memory?.rss)}</b></div>
                    <div className="stat"><span>WS clients</span><b>{platform.sockets?.total ?? '—'}</b></div>
                    <div className="stat"><span>Live tables</span><b>{platform.tables?.live ?? '—'}</b></div>
                    <div className="stat"><span>Tournament rooms</span><b>{platform.tournaments?.rooms ?? '—'}</b></div>
                    <div className="stat"><span>Database</span><b>{fmtBytes(platform.db?.sizeBytes)}</b></div>
                    <div className="stat"><span>Disk free</span><b>{fmtBytes(platform.disk?.freeBytes)}</b><div className="muted small">{platform.disk?.usedPct != null ? `${platform.disk.usedPct}% used` : '—'}</div></div>
                  </div>
                  <div className="grid g2">
                    <div className="admin-card">
                      <div className="panel-title">Server</div>
                      <div className="kv"><span>Version</span><b>{platform.server?.version ?? '—'} · {platform.server?.build ?? '—'}</b></div>
                      <div className="kv"><span>Node / PID</span><b>{platform.server?.node ?? '—'} · {platform.server?.pid ?? '—'}</b></div>
                      <div className="kv"><span>Environment</span><b>{platform.server?.env ?? '—'} · {platform.server?.platform}/{platform.server?.arch}</b></div>
                      <div className="kv"><span>CPU / load</span><b>{platform.server?.cpus ?? '—'} cores · {(platform.server?.load || []).map((n: number) => n.toFixed(2)).join(' / ') || '—'}</b></div>
                      <div className="kv"><span>Disk</span><b>{fmtBytes(platform.disk?.freeBytes)} free of {fmtBytes(platform.disk?.totalBytes)} ({platform.disk?.usedPct ?? '—'}%)</b></div>
                      <div className="kv"><span>Database</span><b>{fmtBytes(platform.db?.sizeBytes)} + {fmtBytes(platform.db?.walBytes)} WAL</b></div>
                      <div className="kv"><span>Users / hands</span><b>{platform.db?.users ?? '—'} / {platform.db?.hands ?? '—'}</b></div>
                      <div className="kv"><span>Tables / tournaments</span><b>{platform.db?.tables ?? '—'} / {platform.db?.tournaments ?? '—'}</b></div>
                      <div className="muted small" style={{ marginTop: 8, wordBreak: 'break-all' }}>{platform.db?.path || ''}</div>
                    </div>
                    <div className="admin-card">
                      <div className="panel-title">Connections</div>
                      <div className="kv"><span>WebSocket clients</span><b>{platform.sockets?.total ?? '—'}</b></div>
                      <div className="kv"><span>Identified users</span><b>{platform.sockets?.users ?? '—'}</b></div>
                      <div className="kv"><span>Live seats</span><b>{platform.tables?.seats ?? '—'}</b></div>
                      <div className="kv"><span>Table connections</span><b>{platform.tables?.connections ?? '—'}</b></div>
                      <div className="kv"><span>Tournament players left</span><b>{platform.tournaments?.playersLeft ?? '—'}</b></div>
                      <div className="kv"><span>Tournament flights</span><b>{platform.tournaments?.tables ?? '—'}</b></div>
                      <div className="kv"><span>Heap used</span><b>{fmtBytes(platform.memory?.heapUsed)}</b></div>
                    </div>
                  </div>
                  {(platform.tournaments?.stale ?? 0) > 0 && (
                    <div className="admin-card" style={{ marginTop: 12, borderColor: '#5c2a2a', color: '#ffb1b1' }}>
                      <b>{platform.tournaments.stale}</b> running tournament room(s) have no settled-hand snapshot in the last 5 minutes. A crash could lose the current hand.
                    </div>
                  )}
                  <div className="admin-card" style={{ marginTop: 12, padding: 0 }}>
                    <div style={{ padding: '10px 14px' }} className="panel-title">Live tournament rooms <small>{platform.tournaments?.rooms ?? 0} running · {platform.tournaments?.snapshots ?? 0} recovery snapshots{(platform.tournaments?.stale ?? 0) > 0 ? ` · ${platform.tournaments.stale} stale` : ''}</small></div>
                    <table className="admin-table">
                      <thead><tr><th>Event</th><th>Level / blinds</th><th>Players left</th><th>Flights</th><th>Players out</th><th>State</th><th>Recovery</th><th>Actions</th></tr></thead>
                      <tbody>
                        {(platform.tournaments?.items || []).map((r: any) => (
                          <tr key={r.id}>
                            <td><b>{r.name}</b><div className="muted small">{r.mode || 'tournament'}{r.buyin ? ` · buy-in ${playMoney(r.buyin)}` : ''}</div></td>
                            <td>L{r.level} · {r.blinds?.sb ?? '—'}/{r.blinds?.bb ?? '—'}</td>
                            <td>{r.playersLeft ?? '—'}{r.humansLeft != null ? ` (${r.humansLeft} human)` : ''}</td>
                            <td>{r.tables ?? '—'}</td>
                            <td>{r.finished ?? '—'}</td>
                            <td>{r.winner ? `Winner: ${r.winner.nick || r.winner}` : r.nextLevelInMs == null ? '—' : `Next level in ${fmtEta(r.nextLevelInMs)}`}</td>
                            <td>
                              {r.snapshot
                                ? <span title={`Last snapshot ${r.snapshot.at} UTC`}>{fmtSnapshotAt(r.snapshot.at)} · {fmtBytes(r.snapshot.bytes)}</span>
                                : <span className="muted">—</span>}
                              {r.stale ? <div style={{ color: '#ff9a9a' }}>stale {fmtEta(r.snapshotAgeMs)}</div> : null}
                              {r.restoredAt ? <div className="muted small">restored {new Date(r.restoredAt).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' })}</div> : null}
                            </td>
                            <td>
                              {isAdmin && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <button className="btn btn-ghost btn-sm" onClick={async () => {
                                  try {
                                    const result = await api.admin.snapshotTournament(r.id);
                                    setReceipt(`${r.name} · ${result.ok ? 'Snapshot saved' : result.reason}`);
                                    if (result.ok) toast({ kind: 'success', title: 'Snapshot saved', body: `${result.bytes} B · ${result.players} players` });
                                    else toast({ kind: 'info', title: 'Snapshot skipped', body: result.reason });
                                    await refreshPlatform();
                                  } catch (e: any) { toast({ kind: 'error', title: 'Snapshot failed', body: e.message }); }
                                }}>Snapshot</button>
                                <button className="btn btn-ghost btn-sm" disabled={!!readErrors.Platform} onClick={async () => {
                                  if (!confirm(`Advance ${r.name} to level ${(Number(r.level) || 1) + 1}? It takes effect between hands.`)) return;
                                  try {
                                    const result = await api.admin.advanceTournamentLevel(r.id);
                                    setReceipt(`${r.name} · ${result.ok ? 'Level ' + result.level : result.reason}`);
                                    if (result.ok) toast({ kind: 'success', title: `Level ${result.level}`, body: `Blinds ${result.blinds?.sb}/${result.blinds?.bb}` });
                                    else toast({ kind: 'info', title: 'Level not advanced', body: result.reason });
                                    await refreshPlatform();
                                  } catch (e: any) { toast({ kind: 'error', title: 'Level failed', body: e.message }); }
                                }}>Level +1</button>
                              </div>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!(platform.tournaments?.items || []).length && <div className="muted small" style={{ padding: 12 }}>No tournament room is live. A room opens when a registered event starts.</div>}
                  </div>
                  <div className="admin-card" style={{ marginTop: 12, padding: 0 }}>
                    <div style={{ padding: '10px 14px' }} className="panel-title">Live tables <small>{platform.tables?.live ?? 0} running</small></div>
                    <table className="admin-table">
                      <thead><tr><th>Table</th><th>Type</th><th>Players</th><th>Connections</th><th>Hand / street</th></tr></thead>
                      <tbody>
                        {(platform.tables?.items || []).map((t: any) => (
                          <tr key={t.id || t.name}>
                            <td>{t.name}</td>
                            <td>{t.tournamentId ? 'Tournament' : (t.game || 'cash')}</td>
                            <td>{t.players ?? '—'}</td>
                            <td>{t.connections ?? '—'}</td>
                            <td>#{t.hand ?? '—'} · {t.street || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!(platform.tables?.items || []).length && <div className="muted small" style={{ padding: 12 }}>No live table right now.</div>}
                  </div>
                </>
              )}
            </>
          )}

          {section === 'users' && (
            <>
              {isAdmin && <details className="admin-card" style={{ marginBottom: 12 }}>
                <summary>Create organizer or creator</summary>
                <p className="muted">Creates a new identity and its role profile. Existing logins are never overwritten.</p>
                <form className="row admin-provision" onSubmit={async (e) => { e.preventDefault(); setProvisionBusy(true); try { const fn = provision.role === 'organizer' ? api.admin.provisionOrganizer : api.admin.provisionCreator; const { entryFee, nervixpayMerchantId, ...identity } = provision; await fn(provision.role === 'organizer' ? { ...identity, entryFeeCents: Math.round(Number(entryFee) * 100) } : { ...identity, nervixpayMerchantId: nervixpayMerchantId.trim() }); toast({ kind: 'success', title: 'Account created', body: `${provision.nick} is ready` }); setProvision({ ...provision, login: '', nick: '', password: '', description: '', nervixpayMerchantId: '' }); await loadUsers(); } catch (err: any) { toast({ kind: 'error', title: 'Creation failed', body: err.message }); } finally { setProvisionBusy(false); } }}>
                  <select className="admin-input" value={provision.role} onChange={(e) => setProvision({ ...provision, role: e.target.value })} aria-label="Provision role"><option value="organizer">Organizer</option><option value="creator">Creator</option></select>
                  <input className="admin-input" required placeholder="Login" value={provision.login} onChange={(e) => setProvision({ ...provision, login: e.target.value })} />
                  <input className="admin-input" required placeholder="Display name" value={provision.nick} onChange={(e) => setProvision({ ...provision, nick: e.target.value })} />
                  <input className="admin-input" required minLength={6} type="password" placeholder="Temporary password" value={provision.password} onChange={(e) => setProvision({ ...provision, password: e.target.value })} />
                  {provision.role === 'organizer' && <input className="admin-input" placeholder="Club description (optional)" value={provision.description} onChange={(e) => setProvision({ ...provision, description: e.target.value })} />}
                  {provision.role === 'organizer' && <label className="row" style={{ gap: 6 }}>Entry fee (USD)<input className="admin-input" type="number" required min="0" max="1000" step="0.25" value={provision.entryFee} onChange={(e) => setProvision({ ...provision, entryFee: e.target.value })} aria-label="Club entry fee in USD, 0 for free" /></label>}
                  {provision.role === 'creator' && <input className="admin-input" required placeholder="NervixPay merchant ID" autoCapitalize="none" spellCheck={false} maxLength={36} pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" title="The creator's NervixPay merchant ID. It cannot be changed after the account is created." value={provision.nervixpayMerchantId} onChange={(e) => setProvision({ ...provision, nervixpayMerchantId: e.target.value })} />}
                  <button className="btn btn-primary btn-sm" disabled={provisionBusy}>{provisionBusy ? 'Creating…' : 'Create'}</button>
                </form>
              </details>}
              <div className="between" style={{ marginBottom: 10 }}>
                <h2 className="admin-title" style={{ margin: 0 }}>Users</h2>
                <div className="row admin-tools">
                  {isAdmin && <button className="btn btn-ghost btn-sm" disabled={!userTotal} onClick={async () => { try { await api.admin.exportCsv('users', { q, status: userStatus }); } catch (e: any) { toast({ kind: 'error', title: 'Export failed', body: e.message }); } }}>⤓ CSV ({userTotal} {q.trim() || userStatus !== 'all' ? 'matching' : 'users'})</button>}
                  <input className="admin-input" aria-label="Search users" placeholder={drawerSees(user).contact ? 'Search ID, login, nickname or email…' : 'Search ID, login or nickname…'} value={q} onChange={(e) => { setQ(e.target.value); setUserOffset(0); }} />
                  <select className="admin-input" aria-label="User status" value={userStatus} onChange={(e) => { setUserStatus(e.target.value as AdminUserStatus); setUserOffset(0); }}>
                    {USER_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                  <select className="admin-input" aria-label="Users per page" value={userLimit} onChange={(e) => { setUserLimit(Number(e.target.value)); setUserOffset(0); }}>
                    {USER_PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
                  </select>
                </div>
              </div>
              <div className="admin-card" style={{ padding: 0 }}>
                {userError && <div role="alert" data-admin-error="Users">{userError} <button className="btn btn-ghost" onClick={loadUsers}>Retry</button></div>}
                <table className="admin-table admin-users-table">
                  <thead><tr><th>ID</th><th>Player</th><th>Login</th><th>Play Money</th><th>Tickets</th><th>VIP</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {users.length === 0 && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 16 }}>{currentPage ? 'No users match these filters.' : userError ? 'Users unavailable' : 'Loading users…'}</td></tr>}
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>{u.id}</td>
                        <td><div className="row"><Avatar name={u.nick} src={u.avatar} size={22} />{u.nick}</div></td>
                        <td className="muted">{u.login}</td>
                        <td className="gold">{playMoney(u.balance)}</td>
                        <td>{(u.tickets ?? 0).toLocaleString(appLocale())}</td>
                        <td>VIP {u.vip_level}</td>
                        <td><div className="row" style={{ gap: 3 }}>{u.banned ? <span className="tag red">Banned</span> : u.chat_muted ? <span className="tag red">Chat muted</span> : <span className="tag live">Active</span>}{u.is_admin && <span className="tag gtd">Admin</span>}{u.staff_role && <span className="tag gtd">{STAFF_ROLE_NAMES[u.staff_role]}</span>}</div></td>
                        <td>
                          <div className="row" style={{ gap: 3 }}>
                            {(isAdmin || (!u.is_admin && !u.staff_role)) && <button className="btn btn-gold btn-sm" onClick={() => setPlayerDrawerId(u.id)}>Support 360°</button>}
                            {isAdmin && <button className="btn btn-ghost btn-sm" onClick={() => setEditingUser(u)}>Edit</button>}
                            {canHelp(user, 'mute') && (isAdmin || (!u.is_admin && !u.staff_role)) && <button className="btn btn-ghost btn-sm" onClick={() => attempt(u.chat_muted ? 'Chat unmuted' : 'Chat muted', () => api.admin.userAction(u.id, { action: u.chat_muted ? 'unmute' : 'mute' }))}>{u.chat_muted ? 'Unmute' : 'Mute'}</button>}
                            {isAdmin && <MoreActions>
                              <button className="btn btn-ghost btn-sm" onClick={() => quickCredit(u, 100000)}>+1,000</button>
                              <button className="btn btn-ghost btn-sm" onClick={() => quickCredit(u, -100000)}>−1,000</button>
                              {u.id !== user?.id && <button className="btn btn-ghost btn-sm" onClick={() => setBanning(u)}>{u.banned ? 'Unban' : 'Ban'}</button>}
                              {!u.is_admin && <button className="btn btn-ghost btn-sm" onClick={() => setStaffing(u)}>{u.staff_role ? 'Change staff role' : 'Make staff'}</button>}
                              {!isLastAdmin(u) && <button className="btn btn-ghost btn-sm" onClick={() => toggleAdmin(u)}>{u.is_admin ? 'Revoke admin' : 'Make admin'}</button>}
                              {canDeleteUser(u) && <button className="btn btn-ghost btn-sm" onClick={() => deleteUser(u)}>Delete</button>}
                            </MoreActions>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="between" style={{ marginTop: 10 }}>
                <span className="muted">{!currentPage ? '—' : userTotal === 0 ? '0 users' : `${userOffset + 1}–${userPageEnd} of ${userTotal.toLocaleString(appLocale())} users`}</span>
                <div className="row">
                  <button className="btn btn-ghost btn-sm" disabled={!currentPage || userOffset === 0} onClick={() => setUserOffset(Math.max(0, userOffset - userLimit))}>‹ Prev</button>
                  <button className="btn btn-ghost btn-sm" disabled={userOffset + userLimit >= userTotal} onClick={() => setUserOffset(userOffset + userLimit)}>Next ›</button>
                </div>
              </div>
            </>
          )}

          {section === 'tables' && (() => {
            const liveMap = new Map((liveTables || []).map((l: any) => [l.id, l]));
            const gamesList = [...new Set(tables.map((t) => String(t.game || '')).filter(Boolean))];
            const filteredTables = tables.filter((t) => {
              if (tableQuery && !`${t.id} ${t.name} ${t.owner_id || ''}`.toLowerCase().includes(tableQuery.toLowerCase())) return false;
              if (tableGame !== 'all' && t.game !== tableGame) return false;
              if (tableScope === 'public' && (t.private || t.owner_id)) return false;
              if (tableScope === 'private' && !t.private && !t.owner_id) return false;
              if (tableScope === 'chip' && !t.chip_economy) return false;
              if (tableScope === 'live' && liveTables && !liveMap.has(t.id)) return false;
              return true;
            });
            const shown = pageOf(filteredTables, tableOffset, FLOOR_PAGE_SIZE);
            return (
            <>
              <div className="between" style={{ marginBottom: 10 }}>
                <h2 className="admin-title" style={{ margin: 0 }}>Cash tables ({filteredTables.length}/{tables.length})</h2>
                <button className="btn btn-red btn-sm" onClick={() => { setEditing({ kind: 'table' }); startDraft({ name: 'New Table', game: 'holdem', category: 'Gold', sb: 500, bb: 1000, ante: 0, min_buyin: 20000, max_buyin: 100000, seats: 6, speed: 'Normal', enabled: true }); }}>+ New table</button>
              </div>
              <div className="own-toolbar">
                <input className="admin-input" placeholder="Search table name, ID or owner…" value={tableQuery} onChange={(e) => { setTableQuery(e.target.value); setTableOffset(0); }} />
                <select className="admin-input" aria-label="Filter table scope" value={tableScope === 'live' && !liveTables ? 'all' : tableScope} onChange={(e) => { setTableScope(e.target.value as any); setTableOffset(0); }}>
                  <option value="all">All scopes</option>
                  <option value="public">Public platform tables</option>
                  <option value="private">Private / Organizer clubs</option>
                  <option value="chip">Cash Chip tables</option>
                  <option value="live" disabled={!liveTables}>Live running now</option>
                </select>
                <select className="admin-input" aria-label="Filter table game" value={tableGame} onChange={(e) => { setTableGame(e.target.value); setTableOffset(0); }}>
                  <option value="all">All games</option>
                  {gamesList.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div className="admin-card" style={{ padding: 0 }}>
                <table className="admin-table">
                  <thead><tr><th>ID</th><th>Name</th><th>Game &amp; Scope</th><th>Stakes</th><th>Seats</th><th>Live</th><th>Enabled</th><th>Actions</th></tr></thead>
                  <tbody>
                    {filteredTables.length === 0 && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 14 }}>No cash tables match these filters.</td></tr>}
                    {shown.rows.map((t) => {
                      const live = liveMap.get(t.id) as any;
                      return (
                      <tr key={t.id}>
                        <td className="muted">{t.id}</td>
                        <td>
                          <strong>{t.name}</strong>
                          {t.featured ? <span style={{ marginLeft: 6, color: '#f5d27b' }}>★</span> : null}
                        </td>
                        <td>
                          <span style={{ textTransform: 'capitalize' }}>{t.game}</span>
                          <div className="own-item-meta">
                            {t.owner_id ? <span className="own-badge">Owner #{t.owner_id}</span> : null}
                            {t.private ? <span className="own-badge warn">Private</span> : null}
                            {t.chip_economy ? <span className="own-badge ok">Cash Chip</span> : null}
                          </div>
                        </td>
                        <td>{playMoney(t.sb)} / {playMoney(t.bb)}</td>
                        <td>{t.seats}</td>
                        <td>{!liveTables ? <span className="muted">Live status unavailable</span> : live ? <span className="own-badge ok">{live.players} seated · H#{live.hand}</span> : <span className="muted">Idle</span>}</td>
                        <td>{t.enabled ? <span className="tag live">On</span> : <span className="tag red">Off</span>}</td>
                        <td>
                          <div className="row" style={{ gap: 3 }}>
                            <button className="btn btn-gold btn-sm" disabled={opsBusy} onClick={() => void openLiveTableControl(t.id)}>Live</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => { setEditing({ kind: 'table' }); startDraft({ ...t, enabled: !!t.enabled, featured: !!t.featured }); }}>Edit</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setRecord({ kind: 'table', id: t.id, name: t.name })}>History</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => attempt(t.enabled ? 'Table disabled' : 'Table enabled', () => api.admin.saveTable({ ...t, enabled: !t.enabled }))}>{t.enabled ? 'Disable' : 'Enable'}</button>
                            <MoreActions>
                            <button className="btn btn-ghost btn-sm" onClick={async () => { try { const c = await api.admin.duplicateTable(t.id); toast({ kind: 'success', title: 'Table duplicated', body: `${c.name} is disabled; edit and enable it when ready` }); loadAll(); } catch (e: any) { toast({ kind: 'error', title: 'Duplicate failed', body: e.message }); } }}>Duplicate</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => { if (confirm('Delete table ' + t.name + '?')) void attempt('Table deleted', () => api.admin.saveTable({ delete: true, id: t.id })); }}>Delete</button>
                            </MoreActions>
                          </div>
                        </td>
                      </tr>
                    );})}
                  </tbody>
                </table>
              </div>
              <Pager offset={shown.offset} size={FLOOR_PAGE_SIZE} total={filteredTables.length} noun="tables" onOffset={setTableOffset} />
            </>
            );
          })()}

          {section === 'tournaments' && (() => {
            const filteredTourneys = tourneys.filter((t) => {
              if (tourneyQuery && !`${t.id} ${t.name} ${t.owner_id || ''}`.toLowerCase().includes(tourneyQuery.toLowerCase())) return false;
              if (tourneyStatus !== 'all' && t.status !== tourneyStatus) return false;
              if (tourneyScope === 'public' && (t.private || t.owner_id)) return false;
              if (tourneyScope === 'private' && !t.private && !t.owner_id) return false;
              if (tourneyScope === 'chip' && !t.chip_economy) return false;
              return true;
            });
            const shown = pageOf(filteredTourneys, tourneyOffset, FLOOR_PAGE_SIZE);
            return (
            <>
              <div className="between" style={{ marginBottom: 10 }}>
                <h2 className="admin-title" style={{ margin: 0 }}>Tournaments ({filteredTourneys.length}/{tourneys.length})</h2>
                {isAdmin && <div className="row"><button className="btn btn-ghost btn-sm" onClick={() => setShowSundayCrown((v) => !v)}>Sunday Crown ({readErrors['Sunday Crown'] ? 'unavailable' : sundayCrown?.series.length ?? '…'})</button><button className="btn btn-ghost btn-sm" onClick={() => { setEditing({ kind: 'tourney', preset: 'play_flip_go' }); startDraft({ preset: 'play_flip_go', buyin: 100, fee: 0, gtd: 0, max_players: 18, name: 'Flip & Go · Play Money', start_at: localDateTime(Date.now() + 3600000) }); }}>+ Play Money Flip &amp; Go</button><button className="btn btn-ghost btn-sm" onClick={() => { setEditing({ kind: 'tourney', preset: 'play_mystery_battle' }); startDraft({ preset: 'play_mystery_battle', name: 'Mystery Battle Royale · Play Money', start_at: localDateTime(Date.now() + 3600000) }); }}>+ Play Money Mystery Battle</button><button className="btn btn-ghost btn-sm" onClick={() => { setEditing({ kind: 'tourney', preset: 'play_short_deck_pko' }); startDraft({ preset: 'play_short_deck_pko', name: 'Short Deck Bounty · Play Money', start_at: localDateTime(Date.now() + 3600000) }); }}>+ Play Money Short Deck Bounty</button>{paidFlipEnabled && <button className="btn btn-ghost btn-sm" onClick={() => { setEditing({ kind: 'tourney', preset: 'play_holdem_pko' }); startDraft({ preset: 'play_holdem_pko', fill_with_bots: true, name: 'Progressive Knockout · Play Money', start_at: localDateTime(Date.now() + 3600000) }); }}>+ Play Money PKO</button>}<button className="btn btn-red btn-sm" onClick={() => { setEditing({ kind: 'tourney' }); startDraft({ name: 'New Tournament', game: 'holdem', buyin: 1000, fee: 100, gtd: 10000, starting_stack: 10000, blind_speed: 8, late_reg: 90, mode: 'STANDARD', bounty: 0, ticket: '', entrants: 0, status: 'registering', format: 'NLH', start_at: localDateTime(Date.now() + 3600000) }); }}>+ New tournament</button></div>}
              </div>
              {showSundayCrown && !sundayCrown && !readErrors['Sunday Crown'] && <div>Loading Sunday Crown…</div>}
              {showSundayCrown && sundayCrown && !readErrors['Sunday Crown'] && (
                <div className="own-card" style={{ marginBottom: 12 }}>
                  <div className="between" style={{ marginBottom: 8 }}>
                    <div>
                      <h4 style={{ margin: 0 }}>Sunday Crown Recurring Series</h4>
                      <div className="muted small">{sundayCrown?.series?.length ?? 0} organizer series configured · {sundayCrown?.events?.length ?? 0} generated events</div>
                    </div>
                    <button type="button" className="btn btn-gold btn-sm" disabled={opsBusy} onClick={async () => {
                      setOpsBusy(true);
                      try {
                        await adminOwnerApi.sundayCrownPublish();
                        setReceipt('Sunday Crown events published');
                        await refreshCrown();
                        await loadAll();
                        toast({ kind: 'success', title: 'Sunday Crown events published' });
                      } catch (e: any) { toast({ kind: 'error', title: 'Publish failed', body: e?.message }); }
                      finally { setOpsBusy(false); }
                    }}>Publish due Sunday Crowns</button>
                  </div>
                  <table className="admin-table">
                    <thead><tr><th>Organizer</th><th>Club</th><th>Slug</th><th>Enabled</th><th>First Sunday</th></tr></thead>
                    <tbody>
                      {!(sundayCrown?.series || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 10 }}>No Sunday Crown series enabled.</td></tr>}
                      {(sundayCrown?.series || []).map((s: any) => (
                        <tr key={s.owner_id}>
                          <td>#{s.owner_id} · {s.nick || s.login}</td>
                          <td>{s.club_name || '—'}</td>
                          <td><code>{s.slug || '—'}</code></td>
                          <td>{s.enabled ? <span className="own-badge ok">Enabled</span> : <span className="own-badge">Off</span>}</td>
                          <td className="muted small">{s.first_sunday || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="own-toolbar">
                <input className="admin-input" placeholder="Search tournament name, ID or owner…" value={tourneyQuery} onChange={(e) => { setTourneyQuery(e.target.value); setTourneyOffset(0); }} />
                <select className="admin-input" aria-label="Filter tournament status" value={tourneyStatus} onChange={(e) => { setTourneyStatus(e.target.value); setTourneyOffset(0); }}>
                  <option value="all">All statuses</option>
                  <option value="registering">Registering</option>
                  <option value="running">Running</option>
                  <option value="paused">Paused</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <select className="admin-input" aria-label="Filter tournament scope" value={tourneyScope} onChange={(e) => { setTourneyScope(e.target.value as any); setTourneyOffset(0); }}>
                  <option value="all">All scopes</option>
                  <option value="public">Public platform</option>
                  <option value="private">Private / Club</option>
                  <option value="chip">Cash Chip</option>
                </select>
              </div>
              <div className="admin-card" style={{ padding: 0 }}>
                <table className="admin-table">
                  <thead><tr><th>Name</th><th>Buy-in</th><th>GTD</th><th>Entrants</th><th>Start</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {filteredTourneys.length === 0 && <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 14 }}>No tournaments match these filters.</td></tr>}
                    {shown.rows.map((t) => (
                      <tr key={t.id} data-tournament-id={t.id}>
                        <td>
                          <strong>{t.name}</strong>
                          <div className="own-item-meta">
                            {t.owner_id ? <span className="own-badge">Owner #{t.owner_id}</span> : null}
                            {t.private ? <span className="own-badge warn">Private</span> : null}
                            {t.chip_economy ? <span className="own-badge ok">Cash Chip</span> : null}
                            {t.play_money ? <span className="own-badge">Play Money</span> : null}
                          </div>
                        </td>
                        <td className="gold">{tournamentMoney(t, t.buyin + t.fee)}</td>
                        <td>{tournamentMoney(t, t.gtd, true)}</td>
                        <td>{t.entrants}</td>
                        <td className="muted">{new Date(t.start_at).toLocaleString('en-GB')}</td>
                        <td><span className={'tag ' + (t.status === 'running' ? 'live' : 'reg')}>{t.status}</span>{!t.enabled && <span className="tag red">Off</span>}</td>
                        <td>
                          <div className="row" style={{ gap: 3 }}>
                            <button className="btn btn-gold btn-sm" disabled={opsBusy} onClick={() => void openTourneyControl(t.id)}>Control</button>
                            {isAdmin && <><button className="btn btn-ghost btn-sm" onClick={() => { setEditing({ kind: 'tourney', guaranteeLocked: t.guaranteeLocked }); startDraft({ ...t, start_at: localDateTime(t.start_at) }); }}>Edit</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setRecord({ kind: 'tournament', id: t.id, name: t.name })}>History</button>
                            <MoreActions>
                            {canCancelTournament(t) && <button className="btn btn-ghost btn-sm" onClick={() => cancelTournament(t)}>Cancel &amp; refund</button>}
                            {t.managed_rotation_format === 'target' && <button className="btn btn-ghost btn-sm" title={t.status !== 'registering' || Number(t.entrants) !== 0 || Date.parse(t.start_at) <= Date.now() ? 'Locked after booking or start' : 'Bind an eligible future Play Money target'} disabled={t.status !== 'registering' || Number(t.entrants) !== 0 || Date.parse(t.start_at) <= Date.now()} onClick={() => { setEditing({ kind: 'satelliteTarget', source: t }); startDraft({ source_id: t.id, source_name: t.name, target_tournament_id: t.target_tournament_id || '' }); }}>{t.target_tournament_id ? 'Change target' : 'Set target'}</button>}
                            <button className="btn btn-ghost btn-sm" onClick={async () => { try { const audit = await api.admin.tournamentAudit(t.id); setEditing({ kind: 'tourneyAudit', data: audit }); } catch (e: any) { toast({ kind: 'error', title: 'Audit failed', body: e.message }); } }}>Audit</button>{(t.enabled || ['registering', 'running'].includes(t.status)) && <button className="btn btn-ghost btn-sm" onClick={() => { if (confirm('Delete ' + t.name + '? An event anyone entered is switched off and keeps its history.')) void attempt('Tournament removed', () => api.admin.saveTournament({ delete: true, id: t.id })); }}>Delete</button>}
                            </MoreActions></>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager offset={shown.offset} size={FLOOR_PAGE_SIZE} total={filteredTourneys.length} noun="tournaments" onOffset={setTourneyOffset} />
            </>
            );
          })()}

          {section === 'waitlists' && <AdminWaitlists />}

          {section === 'chatmod' && <AdminChatModeration />}

          {section === 'banners' && <AdminCampaigns key={settingsShown} onHistory={(id, name) => setRecord({ kind: 'campaign', id, name })} onDirtyChange={setFormDirty} />}

          {section === 'missions' && (
            <>
              <div className="between" style={{ marginBottom: 10 }}>
                <h2 className="admin-title" style={{ margin: 0 }}>Missions</h2>
                <button className="btn btn-red btn-sm" onClick={() => { setEditing({ kind: 'mission' }); startDraft({ title: 'New mission', description: '', goal: 5, progress: 0, reward: 1000, reward_kind: 'USD', active: true, sort: 10 }); }}>+ New mission</button>
              </div>
              <div className="admin-card" style={{ padding: 0 }}>
                <table className="admin-table">
                  <thead><tr><th>ID</th><th>Title</th><th>Goal</th><th>Progress</th><th>Reward</th><th>Claimed</th><th>Active</th><th>Actions</th></tr></thead>
                  <tbody>
                    {missions.map((m) => (
                      <tr key={m.id}>
                        <td className="muted">{m.id}</td><td>{m.title}</td><td>{m.goal}</td><td>{m.progress}</td>
                        <td className="gold">{walletAmount(m.reward_kind, m.reward)} {walletName(m.reward_kind)}</td>
                        <td>{m.claimed ? 'Yes' : 'No'}</td>
                        <td>{m.active ? <span className="tag live">On</span> : <span className="tag red">Off</span>}</td>
                        <td>
                          <div className="row" style={{ gap: 3 }}>
                            <button className="btn btn-ghost btn-sm" onClick={() => { setEditing({ kind: 'mission' }); startDraft({ ...m, active: !!m.active }); }}>Edit</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => setRecord({ kind: 'mission', id: m.id, name: m.title })}>History</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => { if (confirm(`Reset "${m.title}"? Every player can claim it again.`)) void attempt('Mission reset', () => api.admin.saveMission({ id: m.id, reset: true })); }}>Reset</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {section === 'branding' && (
            <>
              <h2 className="admin-title">Branding</h2>
              <p className="muted small" style={{ marginTop: -6, marginBottom: 14 }}>
                Upload a replacement wordmark and lobby banner. Images are stored locally in the database and served
                immediately to every window — no rebuild required.
              </p>
              <div className="grid g2">
                {[
                  { slot: 'logo', title: 'Wordmark / logo', hint: 'Transparent PNG recommended (about 216×48, white artwork).', url: brand.logo, bg: '#141414' },
                  { slot: 'promo', title: 'Lobby banner', hint: 'Wide image, ideally 845×143. It is cropped to fit.', url: brand.promo, bg: '#2a1a0e' },
                  { slot: 'intro', title: 'Startup card · phones', hint: 'Shown after the logo when the app opens. Portrait, ideally 1080×2340 (9:19.5). It fills phone screens from the top, so shorter phones trim the bottom: keep the headline near the top and nothing vital in the bottom tenth. Portrait tablets show it whole.', url: brand.intro, bg: '#070507' },
                  { slot: 'introWide', title: 'Startup card · tablets and desktop', hint: 'Optional. Landscape, ideally 1920×1080 (16:9), for screens wider than tall. It fills 16:10 and 16:9 screens. Without it, those screens show the phone card whole, centred.', url: brand.introWide, bg: '#070507' },
                ].map((item) => (
                  <div key={item.slot} className="admin-card">
                    <div className="panel-title">{item.title}</div>
                    <div style={{ height: item.slot === 'logo' ? 90 : item.slot.startsWith('intro') ? 240 : 120, background: item.bg, borderRadius: 6, display: 'grid', gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)', placeItems: 'center', overflow: 'hidden', border: '1px solid #2a2c35' }}>
                      {item.url ? <img src={item.url} alt="" style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain' }} /> : <span className="muted small">Uses the phone card</span>}
                    </div>
                    <div className="muted small" style={{ margin: '8px 0' }}>{item.hint}</div>
                    <div className="row">
                      <label className="btn btn-red btn-sm" style={{ cursor: 'pointer' }}>
                        Upload image
                        <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          if (f.size > 3 * 1024 * 1024) { toast({ kind: 'error', title: 'Image too large', body: '3 MB maximum' }); return; }
                          const reader = new FileReader();
                          reader.onload = async () => {
                            try {
                              await api.admin.saveBrand(item.slot, String(reader.result));
                              await refreshBrand();
                              toast({ kind: 'success', title: 'Branding updated', body: item.title });
                            } catch (err: any) { toast({ kind: 'error', title: 'Upload failed', body: err.message }); }
                          };
                          reader.readAsDataURL(f);
                          e.currentTarget.value = '';
                        }} />
                      </label>
                      <button className="btn btn-ghost btn-sm" onClick={async () => {
                        try { await api.admin.resetBrand(item.slot); await refreshBrand(); toast({ kind: 'info', title: 'Reset to default', body: item.title }); }
                        catch (err: any) { toast({ kind: 'error', title: 'Reset failed', body: err.message }); }
                      }}>{item.slot === 'introWide' ? 'Remove' : 'Reset to default'}</button>
                    </div>
                  </div>
                ))}
                <StartupCardSeconds />
              </div>
            </>
          )}

          {section === 'settings' && <><VersionsButton onClick={() => setRecord({ kind: 'settings', id: '' })} /><AdminGameSettings key={settingsShown} onOpen={openSection} onDirtyChange={setFormDirty} /></>}

          {section === 'transactions' && <AdminTransactions />}
          {section === 'close' && <AdminDailyClose onPlayer={openPlayer} onChanged={() => void loadAttention()} />}
          {section === 'fairplay' && <AdminFairPlay caseId={Number(new URLSearchParams(route.split('?')[1] || '').get('case')) || null} onCase={(id) => navigate(`/admin?section=fairplay${id ? `&case=${id}` : ''}`)}
            onOpenCase={openCase} onHand={openHand} onPlayer={openPlayer} onChanged={() => void loadAttention()} />}

          {section === 'hands' && <AdminHands onHand={setHandView} />}
          {section === 'reports' && <AdminReports onHand={setHandView} onChanged={() => void loadAttention()} onCase={isAdmin || user?.staff_role === 'fairplay' ? (body) => void openCase(body) : undefined} />}
          {section === 'reports' && isAdmin && <AdminSharedSeats onCase={(body) => void openCase(body)} />}

          {section === 'analytics' && <AdminAnalytics />}
          {section === 'messages' && <AdminMessages key={settingsShown} onDirtyChange={setFormDirty} />}
          {section === 'team' && <AdminTeam onPlayer={openPlayer} onChanged={() => void loadAttention()} onFindPerson={() => openSection('users')} />}
          {section === 'audit' && <AdminAuditLog />}
          {section === 'snapshots' && <AdminBackups />}
          {section === 'releases' && <AdminReleases />}
          {section === 'stuck' && <AdminStuckFlows />}
          {section === 'support' && <AdminSupportRequests claimCountTurn={claimSupportTurn} onOpenCount={reportSupportCount} />}

          {section === 'chat' && (
            <>
              <h2 className="admin-title">Announcements</h2>
              <div className="admin-card">
                <p className="muted small">Send a message to the lobby chat. Every player there sees it.</p>
                <div className="row">
                  <input className="admin-input" style={{ flex: 1 }} placeholder="Announcement text…" value={notice} onChange={(e) => setNotice(e.target.value)} />
                  <button className="btn btn-red" disabled={isSending || !notice.trim()} onClick={() => void once(async () => { try { await api.admin.chat(notice); setNotice(''); toast({ kind: 'success', title: 'Announcement sent' }); } catch (e: any) { toast({ kind: 'error', title: 'Announcement not sent', body: e.message }); } })}>Send</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {editingUser && <AdminUserEdit user={editingUser} onClose={() => setEditingUser(null)} onSaved={async () => { setEditingUser(null); toast({ kind: 'success', title: 'User updated' }); await loadAll(); }} />}

      {editing && (
        <div className={"modal-backdrop" + (editing.preset === 'play_flip_go' ? ' flip-go-create-backdrop' : '')} onClick={closeDraft}>
          <div className={"modal wide" + (editing.kind === 'tourney' ? ' tournament-editor' : '') + (editing.kind === 'satelliteTarget' ? ' satellite-target-modal' : '') + (editing.preset === 'play_flip_go' ? ' flip-go-create-modal' : '')} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><h3>{formTitle(editing.kind, !local.id)}</h3><button className="title-icon" onClick={closeDraft}>✕</button></div>
            <div className="modal-body">
              {editing.kind === 'table' && (
                <div className="admin-form">
                  {['name', 'category', 'speed'].map((f) => (
                    <Field key={f} label={f[0].toUpperCase() + f.slice(1)}><input className="admin-input" value={local[f] ?? ''} onChange={(e) => setLocal({ ...local, [f]: e.target.value })} /></Field>
                  ))}
                  <Field label="Game"><select className="admin-select" value={local.game ?? ''} onChange={(e) => setLocal({ ...local, game: e.target.value })}>{!['holdem', 'omaha', 'omaha5', 'shortdeck', 'rush', 'rushplo', 'aof'].includes(local.game) && local.game && <option value={local.game}>{local.game} (existing)</option>}<option value="holdem">Hold'em</option><option value="omaha">PLO 4</option><option value="omaha5">PLO 5</option><option value="shortdeck">Short Deck</option><option value="rush">Rush</option><option value="rushplo">Rush PLO</option><option value="aof">All-in or Fold</option></select></Field>
                  {['sb', 'bb', 'ante', 'min_buyin', 'max_buyin', 'seats'].map((f) => (
                    <Field key={f} label={fieldLabel('table', f, local)}><input className="admin-input" type="number" min={editing.preset==='play_flip_go'?(f==='buyin'?1:f==='max_players'?2:0):undefined} step={1} value={local[f] ?? 0} onChange={(e) => setLocal({ ...local, [f]: Number(e.target.value) })} /></Field>
                  ))}
                  <Field label="Action time (s, 5-300; blank = 15)"><input className="admin-input" type="number" min={5} max={300} value={local.action_seconds ?? ''} onChange={(e) => setLocal({ ...local, action_seconds: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
                  <Field label="Featured"><input type="checkbox" checked={!!local.featured} onChange={(e) => setLocal({ ...local, featured: e.target.checked })} /></Field>
                  <Field label="Enabled"><input type="checkbox" checked={local.enabled !== false} onChange={(e) => setLocal({ ...local, enabled: e.target.checked })} /></Field>
                </div>
              )}
              {editing.kind === 'tourney' && (
                <div className="admin-form">
                  {editing.preset==='play_flip_go'&&<label><input type="checkbox" checked={local.fill_with_bots===true} onChange={e=>setLocal({...local,fill_with_bots:e.target.checked})}/> Fill to 12 entrants with Play Money bots at start (100 PLAY, no fee)</label>}
                  {editing.preset === 'play_flip_go' && <div className="admin-note">Set the Play Money prize contribution and fee per stack. Each stack gives 1,000 tournament chips. Fees stay outside the prize pool; a zero guarantee pays out the entry pool. Flip &amp; Go uses Hold’em with eight qualifying flights.</div>}
                  {editing.preset === 'play_mystery_battle' && <div className="admin-note">Fixed preset: 92 prize contribution + 8 fee, 18 players, 1,000 starting chips. Eight final-table envelopes total 756 PLAY; places pay 400 / 300 / 200 PLAY.</div>}
                  {editing.preset === 'play_short_deck_pko' && <div className="admin-note">Fixed preset: 994 entry + 86 fee, 500 bounty, 144 seats. Settlement uses Play Money Short Deck PKO rules.</div>}
                  <Field label="Name"><input className="admin-input" value={local.name ?? ''} onChange={(e) => setLocal({ ...local, name: e.target.value })} /></Field>
                  {(editing.preset === 'play_mystery_battle' || editing.preset === 'play_holdem_pko' ? [] : editing.preset === 'play_flip_go' ? ['buyin','fee','gtd','max_players'] : ['buyin', 'fee', 'gtd', 'starting_stack', 'blind_speed', 'late_reg', 'bounty']).map((f) => (
                    <Field key={f} label={fieldLabel('tourney', f, local) + (f === 'gtd' && guaranteeLocked ? ' · Locked after entry' : '')}><input disabled={f === 'gtd' && guaranteeLocked} className="admin-input" type="number" min={editing.preset==='play_flip_go'?(f==='buyin'?1:f==='max_players'?2:0):undefined} step={1} value={local[f] ?? 0} onChange={(e) => setLocal({ ...local, [f]: Number(e.target.value) })} /></Field>
                  ))}
                  <Field label="Start (local time)"><input className="admin-input" type="datetime-local" value={local.start_at ?? ''} onChange={(e) => setLocal({ ...local, start_at: e.target.value })} /></Field>
                  {editing.preset === 'play_flip_go' && <FlipGoPrizeTablesEditor value={local.go_prize_tables} onChange={(go_prize_tables) => setLocal({ ...local, go_prize_tables })} />}
                  {editing.preset === 'play_holdem_pko' && <p>100 PLAY entry: 50 to prizes and 50 to bounties. Players start with 1,000 chips. Bots fill vacant seats at start until three players are registered.</p>}
                  {editing.preset !== 'play_flip_go' && editing.preset !== 'play_mystery_battle' && editing.preset !== 'play_holdem_pko' && <>
                  <Field label="Status"><select className="admin-select" value={local.status} onChange={(e) => setLocal({ ...local, status: e.target.value })}><option>registering</option><option>running</option><option>completed</option></select></Field>
                  <Field label="Format"><select className="admin-select" value={local.format} onChange={(e) => setLocal({ ...local, format: e.target.value })}><option>NLH</option><option>PLO</option><option>Short Deck</option></select></Field>
                  <Field label="Game"><select className="admin-select" value={local.game || 'holdem'} onChange={(e) => setLocal({ ...local, game: e.target.value })}><option value="holdem">Hold'em</option><option value="omaha">PLO</option><option value="shortdeck">Short Deck</option></select></Field>
                  <Field label="Mode"><select className="admin-select" value={local.mode || 'STANDARD'} onChange={(e) => setLocal({ ...local, mode: e.target.value })}><option>STANDARD</option><option>BOUNTY</option><option>MYSTERY</option><option>SATELLITE</option><option>FLIP</option></select></Field>
                  <Field label="Play Money"><input type="checkbox" checked={!!local.play_money} onChange={e=>setLocal({...local,play_money:e.target.checked?1:0})}/></Field>
                  <Field label="Ticket / target"><input className="admin-input" value={local.ticket ?? ''} onChange={(e) => setLocal({ ...local, ticket: e.target.value })} placeholder="Satellite target" /></Field>
                  {local.mode==='SATELLITE'&&<Field label="Target tournament"><select className="admin-select" value={local.target_tournament_id||''} onChange={e=>setLocal({...local,target_tournament_id:e.target.value})}><option value="">Unbound ticket</option>{tourneys.filter((t:any)=>t.id!==local.id&&t.status==='registering'&&t.play_money&&!t.ruleset&&!t.chip_economy&&!t.private).map((t:any)=><option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
                  </>}
                </div>
              )}
              {editing.kind === 'satelliteTarget' && (() => {
                const eligible = tourneys.filter((candidate: any) => candidate.id !== local.source_id && candidate.status === 'registering'
                  && candidate.enabled && candidate.play_money && !candidate.ruleset && !candidate.chip_economy && !candidate.private
                  && candidate.mode !== 'SATELLITE' && Date.parse(candidate.start_at) > Date.now()
                  && Date.parse(candidate.start_at) > Date.parse(editing.source.start_at));
                return <div className="admin-form">
                  <div className="admin-note">Winners will be registered in the selected tournament. You can change this destination until someone registers. Target-stack rules stay the same.</div>
                  <Field label="Satellite"><div>{editing.source.name}</div></Field>
                  <Field label="Target tournament"><select aria-label="Target tournament" className="admin-select" value={local.target_tournament_id || ''} onChange={(e) => setLocal({ ...local, target_tournament_id: e.target.value })}>
                    <option value="">Unbound ticket</option>
                    {eligible.map((candidate: any) => <option key={candidate.id} value={candidate.id}>{candidate.name} · {new Date(candidate.start_at).toLocaleString('en-GB')}</option>)}
                  </select></Field>
                  {!eligible.length && <div className="muted small">No eligible future standard Play Money targets are available yet.</div>}
                </div>;
              })()}
              {editing.kind === 'tourneyAudit' && <div className="admin-card"><h3 style={{ marginTop: 0 }}>{editing.data.tournament.name} · Audit</h3><p className="muted">{editing.data.paging.total} hands · {editing.data.walletPaging.total} wallet entries</p>{editing.data.goDeal && <section aria-label="Paid final-table deal"><h4>Paid final-table deal</h4><p>Receipt: {editing.data.goDeal.id}</p><table className="admin-table"><thead><tr><th>Player ID</th><th>Stack at agreement</th><th>PLAY paid</th></tr></thead><tbody>{editing.data.goDeal.players.map((p:{id:number;stack:number})=><tr key={p.id}><td>{p.id}</td><td>{p.stack.toLocaleString(appLocale())}</td><td>{editing.data.goDeal.awards.find((a:{id:number})=>a.id===p.id)?.amount.toLocaleString(appLocale())}</td></tr>)}</tbody></table></section>}<div className="row"><button className="btn btn-ghost btn-sm" disabled={editing.data.paging.offset === 0} onClick={async () => setEditing({ kind: 'tourneyAudit', data: await api.admin.tournamentAudit(editing.data.tournament.id, { offset: Math.max(0, editing.data.paging.offset - editing.data.paging.limit), walletOffset: editing.data.walletPaging.offset }) })}>‹ Previous hands</button><button className="btn btn-ghost btn-sm" disabled={editing.data.paging.offset + editing.data.paging.limit >= editing.data.paging.total} onClick={async () => setEditing({ kind: 'tourneyAudit', data: await api.admin.tournamentAudit(editing.data.tournament.id, { offset: editing.data.paging.offset + editing.data.paging.limit, walletOffset: editing.data.walletPaging.offset }) })}>Next hands ›</button><button className="btn btn-ghost btn-sm" disabled={editing.data.walletPaging.offset === 0} onClick={async () => setEditing({ kind: 'tourneyAudit', data: await api.admin.tournamentAudit(editing.data.tournament.id, { offset: editing.data.paging.offset, walletOffset: Math.max(0, editing.data.walletPaging.offset - editing.data.walletPaging.limit) }) })}>‹ Previous wallet</button><button className="btn btn-ghost btn-sm" disabled={editing.data.walletPaging.offset + editing.data.walletPaging.limit >= editing.data.walletPaging.total} onClick={async () => setEditing({ kind: 'tourneyAudit', data: await api.admin.tournamentAudit(editing.data.tournament.id, { offset: editing.data.paging.offset, walletOffset: editing.data.walletPaging.offset + editing.data.walletPaging.limit }) })}>Next wallet ›</button></div>{editing.data.hands.map((h: any) => <details key={h.hand_id || h.hand_no}><summary>Hand {h.hand_no} · {h.table_name} · Pot {h.pot}</summary><pre style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' }}>{JSON.stringify({ board: h.board, actions: h.actions, result: h.result, players: h.players, dealReceipt: h.meta?.goDealId, forcedBets: h.meta?.posting }, null, 2)}</pre></details>)}<h4>Player wallet entries</h4><pre style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' }}>{JSON.stringify(editing.data.walletEntries, null, 2)}</pre></div>}
              {editing.kind === 'mission' && (
                <div className="admin-form">
                  <Field label="Title"><input className="admin-input" value={local.title ?? ''} onChange={(e) => setLocal({ ...local, title: e.target.value })} /></Field>
                  <Field label="Description"><input className="admin-input" value={local.description ?? ''} onChange={(e) => setLocal({ ...local, description: e.target.value })} /></Field>
                  <Field label="Goal"><input className="admin-input" type="number" value={local.goal ?? 1} onChange={(e) => setLocal({ ...local, goal: Number(e.target.value) })} /></Field>
                  <Field label={`Reward (${walletAmount(local.reward_kind, Number(local.reward) || 0)} ${walletName(local.reward_kind)})`}><input className="admin-input" type="number" value={local.reward ?? 100} onChange={(e) => setLocal({ ...local, reward: Number(e.target.value) })} /></Field>
                  <Field label="Reward kind"><select className="admin-select" value={local.reward_kind} onChange={(e) => setLocal({ ...local, reward_kind: e.target.value })}><option value="USD">Play Money (in cents)</option><option value="PLAY">Play Money (whole)</option><option value="TICKET">Tickets</option><option value="GEM">Gems</option></select></Field>
                  <Field label="Active"><input type="checkbox" checked={local.active !== false} onChange={(e) => setLocal({ ...local, active: e.target.checked })} /></Field>
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button className="btn btn-dark" onClick={closeDraft}>{editing.kind === 'tourneyAudit' ? 'Close' : 'Cancel'}</button>
              {editing.kind !== 'tourneyAudit' && <button
                className="btn btn-red"
                disabled={isSending || isUnnamed}
                onClick={() => void once(async () => {
                  if (editing.kind === 'table') await saveTable();
                  else if (editing.kind === 'tourney') await saveTourney();
                  else if (editing.kind === 'satelliteTarget') await bindSatelliteTarget();
                  else if (editing.kind === 'mission') await saveMission();
                })}
              >Save</button>}
            </div>
          </div>
        </div>
      )}
      {liveTableModal && (
        <div className="modal-backdrop" onClick={() => setLiveTableModal(null)}>
          <div className="modal wide floor-control" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Live Table Control · {liveTableModal.table?.name || liveTableModal.table?.id}</h3>
              <button className="title-icon" onClick={() => setLiveTableModal(null)}>✕</button>
            </div>
            <div className="modal-body">
              <div className="own-kpis">
                <div className="own-kpi"><span>Status</span><b>{liveTableModal.live?.running ? 'Running' : 'Idle'}</b></div>
                <div className="own-kpi"><span>Hand / Street</span><b>#{liveTableModal.live?.handNo ?? 0} · {liveTableModal.live?.street || 'idle'}</b></div>
                <div className="own-kpi"><span>Pot</span><b>{playMoney(liveTableModal.live?.pot || 0)}</b></div>
                <div className="own-kpi"><span>Connections</span><b>{liveTableModal.live?.connections ?? 0}</b></div>
              </div>
              {liveTableModal.table?.financialError || liveTableModal.live?.financialError ? (
                <div className="own-notice err">Financial error: {liveTableModal.table?.financialError || liveTableModal.live?.financialError}</div>
              ) : null}
              {Boolean(liveTableModal.table?.chip_economy || liveTableModal.reconcile) && (
                <TableReconciliation value={liveTableModal.reconcile} />
              )}
              <div className="own-card" style={{ padding: 0, marginBottom: 10 }}>
                <div className="between" style={{ padding: '8px 12px' }}>
                  <strong>Seated Players ({liveTableModal.live?.seated?.length || 0})</strong>
                  <input className="admin-input" placeholder="Kick audit reason…" value={liveTableReason} onChange={(e) => setLiveTableReason(e.target.value)} />
                </div>
                <table className="admin-table">
                  <thead><tr><th>Seat</th><th>Player</th><th>Stack</th><th>State</th><th>Action</th></tr></thead>
                  <tbody>
                    {!(liveTableModal.live?.seated || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 10 }}>No seated players.</td></tr>}
                    {(liveTableModal.live?.seated || []).map((s: any) => (
                      <tr key={s.seat}>
                        <td>#{s.seat}</td>
                        <td>{s.nick} {s.isBot ? <span className="own-badge">Bot</span> : <span className="muted small">(#{s.id})</span>}</td>
                        <td>{playMoney(s.stack || 0)}</td>
                        <td className="muted small">{s.inHand ? 'In hand' : s.sittingOut ? 'Sitting out' : s.away ? 'Away' : 'Ready'}</td>
                        <td>
                          <button type="button" className="btn btn-ghost btn-sm" disabled={opsBusy} onClick={async () => {
                            setOpsBusy(true);
                            try {
                              await adminOwnerApi.tableKick(liveTableModal.table.id, s.id, liveTableReason || 'Admin seat removal');
                              setLiveTableReason('');
                              toast({ kind: 'success', title: 'Player removed from table', body: s.nick });
                              setLiveTableModal(await adminOwnerApi.tableLive(liveTableModal.table.id));
                              await loadAll();
                            } catch (e: any) { toast({ kind: 'error', title: 'Kick failed', body: e?.message }); }
                            finally { setOpsBusy(false); }
                          }}>Kick seat</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="own-actions" style={{ justifyContent: 'space-between' }}>
                <div className="row" style={{ flex: 1 }}>
                  <input className="admin-input" style={{ flex: 1 }} placeholder="Send table announcement…" value={liveTableNotice} onChange={(e) => setLiveTableNotice(e.target.value)} />
                  <button type="button" className="btn btn-gold btn-sm" disabled={opsBusy || !liveTableModal.live?.running || !liveTableNotice.trim()} onClick={async () => {
                    setOpsBusy(true);
                    try {
                      await adminOwnerApi.tableAnnounce(liveTableModal.table.id, liveTableNotice.trim());
                      setLiveTableNotice('');
                      toast({ kind: 'success', title: 'Table announcement sent' });
                    } catch (e: any) { toast({ kind: 'error', title: 'Announce failed', body: e?.message }); }
                    finally { setOpsBusy(false); }
                  }}>Announce</button>
                </div>
                {liveTableModal.live?.running && (
                  <button type="button" className="btn btn-red btn-sm" disabled={opsBusy} onClick={async () => {
                    if (!window.confirm(`Close live table "${liveTableModal.table.name}" and cash out every player?`)) return;
                    setOpsBusy(true);
                    try {
                      const tok = getToken();
                      const res = await fetch(`/api/admin/live/${encodeURIComponent(liveTableModal.table.id)}/close`, {
                        method: 'POST',
                        headers: tok ? { authorization: `Bearer ${tok}` } : {},
                      });
                      if (!res.ok) throw new Error(`Close failed (${res.status})`);
                      toast({ kind: 'success', title: 'Live table closed' });
                      setLiveTableModal(null);
                      await loadAll();
                    } catch (e: any) { toast({ kind: 'error', title: 'Close failed', body: e?.message }); }
                    finally { setOpsBusy(false); }
                  }}>Close live table</button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tourneyControlModal && (
        <div className="modal-backdrop" onClick={() => setTourneyControlModal(null)}>
          <div className="modal wide floor-control" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Tournament Control · {tourneyControlModal.tournament?.name}</h3>
              <button className="title-icon" onClick={() => setTourneyControlModal(null)}>✕</button>
            </div>
            <div className="modal-body">
              {readErrors['Tournament control'] && <div role="alert">Tournament control stale · {readErrors['Tournament control']}
                <button className="btn btn-ghost" onClick={refreshControl}>Retry</button>
              </div>}
              <div className="own-kpis">
                <div className="own-kpi"><span>Status</span><b>{tourneyControlModal.tournament?.status}</b></div>
                <div className="own-kpi"><span>Room</span><b>{tourneyControlModal.room?.running ? (tourneyControlModal.room.paused ? 'PAUSED' : 'Running') : 'Not running'}</b></div>
                <div className="own-kpi"><span>Level / Players left</span><b>L{tourneyControlModal.room?.level ?? 0} · {tourneyControlModal.room?.playersLeft ?? 0}</b></div>
                <div className="own-kpi"><span>Flights / Finished</span><b>{tourneyControlModal.room?.flights?.length ?? 0} · {tourneyControlModal.room?.finished ?? 0}</b></div>
              </div>
              {tourneyControlModal.room?.paused && tourneyControlModal.room?.pauseReason && (
                <div className="own-notice err">Paused at {fmtLocalDate(tourneyControlModal.room.pausedAt)}: {tourneyControlModal.room.pauseReason}</div>
              )}
              {tourneyControlModal.room?.running && (
                <div className="own-card" style={{ marginBottom: 10 }}>
                  <h4>Live Room Actions</h4>
                  <div className="own-actions">
                    {!tourneyControlModal.room.paused ? (
                      <>
                        <input className="admin-input" placeholder="Pause reason…" value={tourneyPauseReason} onChange={(e) => setTourneyPauseReason(e.target.value)} />
                        <button type="button" className="btn btn-gold btn-sm" disabled={opsBusy} onClick={async () => {
                          setOpsBusy(true);
                          try {
                            await adminOwnerApi.tournamentPause(tourneyControlModal.tournament.id, tourneyPauseReason || 'Paused by operator');
                            setTourneyPauseReason('');
                            toast({ kind: 'success', title: 'Tournament paused' });
                            await refreshControl();
                          } catch (e: any) { toast({ kind: 'error', title: 'Pause failed', body: e?.message }); }
                          finally { setOpsBusy(false); }
                        }}>Pause hands</button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-gold btn-sm" disabled={opsBusy} onClick={async () => {
                        setOpsBusy(true);
                        try {
                          await adminOwnerApi.tournamentResume(tourneyControlModal.tournament.id);
                          toast({ kind: 'success', title: 'Tournament resumed' });
                          await refreshControl();
                        } catch (e: any) { toast({ kind: 'error', title: 'Resume failed', body: e?.message }); }
                        finally { setOpsBusy(false); }
                      }}>Resume tournament</button>
                    )}
                    {isAdmin && <><button type="button" className="btn btn-ghost btn-sm" disabled={opsBusy} onClick={async () => {
                      setOpsBusy(true);
                      try {
                        const r = await api.admin.advanceTournamentLevel(tourneyControlModal.tournament.id);
                        toast({ kind: r.ok ? 'success' : 'info', title: r.ok ? `Level ${r.level}` : (r.reason || 'Unchanged') });
                        await refreshControl();
                      } catch (e: any) { toast({ kind: 'error', title: 'Level advance failed', body: e?.message }); }
                      finally { setOpsBusy(false); }
                    }}>Level +1</button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={opsBusy} onClick={async () => {
                      setOpsBusy(true);
                      try {
                        const r = await api.admin.snapshotTournament(tourneyControlModal.tournament.id);
                        toast({ kind: r.ok ? 'success' : 'info', title: r.ok ? 'Snapshot saved' : (r.reason || 'Skipped') });
                      } catch (e: any) { toast({ kind: 'error', title: 'Snapshot failed', body: e?.message }); }
                      finally { setOpsBusy(false); }
                    }}>Snapshot</button></>}
                  </div>
                  <div className="own-actions" style={{ marginTop: 8 }}>
                    <input className="admin-input" style={{ flex: 1 }} placeholder="Broadcast announcement to all tournament flights…" value={tourneyNotice} onChange={(e) => setTourneyNotice(e.target.value)} />
                    <button type="button" className="btn btn-primary btn-sm" disabled={opsBusy || !tourneyNotice.trim()} onClick={async () => {
                      setOpsBusy(true);
                      try {
                        await adminOwnerApi.tournamentAnnounce(tourneyControlModal.tournament.id, tourneyNotice.trim());
                        setTourneyNotice('');
                        toast({ kind: 'success', title: 'Announcement delivered' });
                      } catch (e: any) { toast({ kind: 'error', title: 'Announce failed', body: e?.message }); }
                      finally { setOpsBusy(false); }
                    }}>Broadcast</button>
                  </div>
                </div>
              )}

              <div className="own-card" style={{ padding: 0 }}>
                <div className="between" style={{ padding: '8px 12px' }}>
                  <strong>Registered Entrants ({tourneyControlModal.entrants?.length || 0})</strong>
                  {tourneyControlModal.tournament?.status === 'registering' && !tourneyControlModal.tournament?.chip_economy && (
                    <input className="admin-input" placeholder="Unregister & refund reason…" value={tourneyUnregReason} onChange={(e) => setTourneyUnregReason(e.target.value)} />
                  )}
                </div>
                <table className="admin-table">
                  <thead><tr><th>Player</th><th>Entry ID</th><th>Registered</th><th>Action</th></tr></thead>
                  <tbody>
                    {!(tourneyControlModal.entrants || []).length && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 10 }}>No entrants.</td></tr>}
                    {(tourneyControlModal.entrants || []).map((e: any) => (
                      <tr key={`${e.user_id}-${e.created_at}`}>
                        <td><button type="button" className="ma-text-button" disabled={!areas.some(({ key }) => key === 'users')} onClick={() => setPlayerDrawerId(e.user_id)}>#{e.user_id} · {e.nick || e.login}</button></td>
                        <td className="muted small">{e.entry_id || '—'}</td>
                        <td className="muted small">{fmtLocalDate(e.created_at)}</td>
                        <td>
                          {tourneyControlModal.tournament?.status === 'registering' && !tourneyControlModal.tournament?.chip_economy && (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={opsBusy} onClick={async () => {
                              setOpsBusy(true);
                              try {
                                await adminOwnerApi.tournamentUnregister(tourneyControlModal.tournament.id, e.user_id, tourneyUnregReason || 'Admin unregister & refund');
                                setTourneyUnregReason('');
                                toast({ kind: 'success', title: 'Entrant unregistered & refunded' });
                                await refreshControl();
                                await loadAll();
                              } catch (err: any) { toast({ kind: 'error', title: 'Unregister failed', body: err?.message }); }
                              finally { setOpsBusy(false); }
                            }}>Unregister &amp; refund</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {playerDrawerId !== null && (
        <AdminPlayerDrawer
          key={playerDrawerId}
          userId={playerDrawerId}
          tournaments={tourneys}
          onClose={() => setPlayerDrawerId(null)}
          onInspectHand={setHandView}
          onOpenHand={openHand}
          onOpenRecord={(kind, id) => { setPlayerDrawerId(null); setRecord({ kind, id }); }}
          onRefreshUsers={loadUsers}
        />
      )}

      {record && <AdminRecord key={`${record.kind}-${record.id}`} record={record} hasUnsavedForm={formDirty && sectionOf(record.kind) === section} onClose={() => setRecord(null)} onHand={openHand} onPlayer={openPlayer} onChanged={() => { if (sectionOf(record.kind) === section) setSettingsShown((n) => n + 1); void loadAll(); }} />}
      {staffing && <StaffDialog person={staffing} onDone={() => void loadAll()} onClose={() => setStaffing(null)} />}
      {banning && <SanctionDialog player={banning} action={banning.banned ? 'unban' : 'ban'} onDone={() => void loadAll()} onClose={() => setBanning(null)} />}
      {handView && <HandEvidence hand={handView} onClose={() => setHandView(null)} onPlayer={isAdmin ? openPlayer : undefined} />}

      {grant && (
        <AdminGrantDialog user={grant.user} amount={grant.amount} onDone={grantDone} onCancel={() => setGrant(null)}
          onError={(message) => toast({ kind: 'error', title: 'Failed', body: message })} />
      )}
      <ConfirmLogin />
      </div>
    </PageShell>
  );
}

function TableReconciliation({ value }: { value?: { escrow: number; held: number; reconciled: boolean } | null }) {
  if (!value || !Number.isSafeInteger(value.escrow) || !Number.isSafeInteger(value.held)) {
    return <div className="own-notice err" role="alert">Cash Chip reconciliation unavailable.</div>;
  }
  const difference = value.escrow - value.held;
  const balanced = value.reconciled && difference === 0;
  return (
    <div className={balanced ? 'own-notice ok' : 'own-notice err'} role={balanced ? 'status' : 'alert'}>
      Cash Chip Reconciliation · {balanced ? 'Balanced' : 'Does not balance'} · Escrow: {value.escrow.toLocaleString(appLocale())}
      {' · '}Held: {value.held.toLocaleString(appLocale())} · Discrepancy: {difference.toLocaleString(appLocale())}
    </div>
  );
}
