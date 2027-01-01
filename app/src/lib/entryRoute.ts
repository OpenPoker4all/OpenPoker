import { CASINO_PLUGINS } from './casinoPlugins.ts';

const CLUB_CASINO_PATH = /^\/c\/[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const TABLE_PATH = /^\/table\/[A-Za-z0-9_-]{1,120}$/;
const CLUB_CASINO_RETURN = /^c\/[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

// Pages a player may type or share without the '#'. Tables stay out: they have their own link rules.
const PLAYER_PAGES = new Set(['/tournaments', '/casino', '/slots', '/support', '/rewards', '/promotions', '/leaderboard',
  '/cashier', '/settings', '/profile', '/hand-history', '/propbet', '/elo', '/responsible-gaming']);

function clubDirectory(search: string): string {
  const club = new URLSearchParams(search).get('club');
  return club && /^\d+$/.test(club) ? '/organizers?club=' + club : '/organizers';
}

/** Preserve hash-based game URLs while supporting the public marketplace entry. */
export function resolveEntryRoute(hash: string, pathname: string, search: string, fallback: string): string {
  const hashRoute = hash.replace(/^#/, '');
  if (hashRoute) return hashRoute;
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/' && new URLSearchParams(search).get('play') === '1') return '/' + search;
  if (path === '/organizers') return clubDirectory(search);
  if (['/marketplace', '/contributor', '/creators', '/organiser', '/presentation'].includes(path) || CLUB_CASINO_PATH.test(path)) return path;
  if (path === '/marketplace/admin') return '/admin?section=marketplace';
  if (path === '/admin') return `/admin${search}`;
  if (PLAYER_PAGES.has(path)) return path + search;
  return fallback;
}

/** The sign-in page with the create-account form already open. */
export const SIGN_UP_ROUTE = '/login?form=register';

/** Pages a signed-out visitor can open. On a club address the bare path is the club's own page. */
export function isPublicPath(tenantSubdomain: string | null, route: string): boolean {
  const [path, query] = route.split('?');
  if (path === '/' && new URLSearchParams(query).get('play') === '1') return false;
  if (['/creators', '/organizers', '/organiser', '/support'].includes(path) || path.startsWith('/c/')) return true;
  return !!tenantSubdomain && (path === '' || path === '/');
}

export function resolveTenantSubdomain(hostname = typeof window === 'undefined' ? '' : window.location.hostname): string | null {
  const host = hostname.toLowerCase();
  const match = host.match(/^([a-z0-9-]+)\.openplayers\.live$/);
  if (!match || match[1] === 'www' || match[1] === 'staging') return null;
  return match[1];
}

/** Keep the Club behind a header login, just like its Request to join button. */
export function clubLoginRoute(route: string, hostname: string): string {
  const [path, query] = route.split('?');
  const tenant = resolveTenantSubdomain(hostname);
  const club = path === '/' && new URLSearchParams(query).get('play') !== '1' &&
    tenant && tenant !== 'creator' && tenant !== 'creators' ? '/c/' + tenant : path;
  return CLUB_CASINO_PATH.test(club) ? '/login?returnTo=' + encodeURIComponent(club.slice(1)) : '/login';
}

/** True when sign-in was opened from a club page's "Request to join". */
export function signInJoinsClub(route: string): boolean {
  const [path, query = ''] = route.split('?');
  const destination = new URLSearchParams(query).get('returnTo');
  return path === '/login' && !!destination && CLUB_CASINO_RETURN.test(destination);
}

/** True for a table a newcomer can only open once an account, guest or registered, exists. */
export function isTableDestination(route: string | null): boolean {
  return !!route && TABLE_PATH.test(route.split('?')[0]);
}

/** Only known internal destinations can be resumed after authentication. */
export function marketplaceAuthDestination(route: string): string | null {
  const [path, query = ''] = route.split('?');
  if (Object.values(CASINO_PLUGINS).some(game => game.launchPath === route)) return route;
  if (path === '/admin') return route;
  // A shared table link opens that table to watch. Its buy-in and seat are left out, so a link never spends
  // the balance of someone who has just signed in: they choose a seat there themselves.
  if (TABLE_PATH.test(path)) return `${path}?observe=1`;
  if (['/marketplace', '/contributor', '/creators', '/organiser', '/support'].includes(path) || CLUB_CASINO_PATH.test(path)) return path;
  const params = new URLSearchParams(query);
  if (path === '/' && params.get('play') === '1') return route;
  const destination = params.get('returnTo');
  const id = params.get('id'), invite = params.get('invite');
  if ((path === '/tournaments' || (path === '/login' && destination === 'tournaments')) && id && !invite) return '/tournaments?' + new URLSearchParams({ id });
  if (id && invite && (path === '/tournaments' || (path === '/login' && destination === 'tournaments'))) {
    return '/tournaments?' + new URLSearchParams({ id, invite });
  }
  if (destination && CLUB_CASINO_RETURN.test(destination)) return `/${destination}`;
  return ['marketplace', 'contributor', 'creators', 'organiser', 'support'].includes(destination || '') ? `/${destination}` : null;
}

/** A running table clock takes priority over normal sign-in navigation. */
export function signInDestination(route: string, user: { is_admin: boolean; activeTableId?: string; clubs?: { slug: string }[] }, lobby: string): string {
  if (user.activeTableId && TABLE_PATH.test(`/table/${user.activeTableId}`)) {
    return `/table/${user.activeTableId}?resume=1`;
  }
  const requested = marketplaceAuthDestination(route);
  if (requested) return requested;
  if (user.is_admin) return '/admin';
  return user.clubs?.length ? `/c/${user.clubs[0].slug}` : lobby;
}
