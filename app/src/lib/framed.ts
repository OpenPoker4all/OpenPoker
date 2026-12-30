/* OpenPlayers shown inside another website (GGPOKER_EMBED_ORIGIN). That website can lay its own page over
   ours and steer a player's clicks, so nothing of an account may be reachable there: a framed page plays
   as a guest only. Its guest session has a key of its own, because some browsers share storage between a
   framed page and the player's own tab. */

type Frame = { self: unknown; top: unknown };

export const isFramed = (win: Frame | undefined = typeof window === 'undefined' ? undefined : window): boolean =>
  Boolean(win) && win!.self !== win!.top;

/** Fixed for the life of the page: a page cannot move in or out of a frame without loading again. */
export const FRAMED = isFramed();

export const tokenKeyFor = (framed: boolean) => (framed ? 'ggpoker.frameGuestToken' : 'ggpoker.token');

/** Requests that open or read an account session. A framed page never sends them. */
export const opensAccount = (path: string) => /^\/api\/auth\/(login|register|recover|session)(?:$|\?)/.test(path);

/** The sign-in form in a tab of its own, which keeps the page the player was asked to return to. */
export function accountTabUrl(origin: string, route: string, form: 'login' | 'register'): string {
  const query = new URLSearchParams(route.startsWith('/login?') ? route.slice('/login?'.length) : '');
  query.set('form', form);
  return `${origin}/#/login?${query}`;
}
