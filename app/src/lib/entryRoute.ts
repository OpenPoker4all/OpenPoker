import { CASINO_PLUGINS } from './casinoPlugins.ts';

const CLUB_CASINO_PATH = /^\/c\/[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const CLUB_CASINO_RETURN = /^c\/[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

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
  return fallback;
}

/** Only known internal destinations can be resumed after authentication. */
/** True when sign-in was opened from a club page's "Request to join". */
export function signInJoinsClub(route: string): boolean {
  const [path, query = ''] = route.split('?');
  const destination = new URLSearchParams(query).get('returnTo');
  return path === '/login' && !!destination && CLUB_CASINO_RETURN.test(destination);
}

export function marketplaceAuthDestination(route: string): string | null {
  const [path, query = ''] = route.split('?');
  if (path === '/casino' && Object.values(CASINO_PLUGINS).some(game => game.launchPath === route)) return route;
  if (path === '/admin') return route;
  if (['/marketplace', '/contributor', '/creators', '/organiser'].includes(path) || CLUB_CASINO_PATH.test(path)) return path;
  const params = new URLSearchParams(query);
  if (path === '/' && params.get('play') === '1') return route;
  const destination = params.get('returnTo');
  const id = params.get('id'), invite = params.get('invite');
  if ((path === '/tournaments' || (path === '/login' && destination === 'tournaments')) && id && !invite) return '/tournaments?' + new URLSearchParams({ id });
  if (id && invite && (path === '/tournaments' || (path === '/login' && destination === 'tournaments'))) {
    return '/tournaments?' + new URLSearchParams({ id, invite });
  }
  if (destination && CLUB_CASINO_RETURN.test(destination)) return `/${destination}`;
  return ['marketplace', 'contributor', 'creators', 'organiser'].includes(destination || '') ? `/${destination}` : null;
}
