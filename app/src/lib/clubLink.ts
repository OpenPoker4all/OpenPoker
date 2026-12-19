/* A club's own link (<slug>.openplayers.live) and the app link an organizer posts to members. */
import { copyToClipboard } from './clipboard.ts';

const INSTALL_PARAM = 'install';

/** True on the club's own link, where installing adds the club's app rather than OpenPlayers. */
export function onClubHost(shareUrl: string, host = typeof window === 'undefined' ? '' : window.location.host): boolean {
  if (!shareUrl || !host) return false;
  try {
    return new URL(shareUrl).host === host;
  } catch {
    return false;
  }
}

/** The link an organizer posts: it opens the club with its app install one tap away. */
export function clubAppLink(shareUrl: string): string {
  return shareUrl ? `${shareUrl.replace(/\/+$/, '')}/#/?${INSTALL_PARAM}=1` : '';
}

/** Whether a hash route came from that app link. */
export function routeAsksInstall(route: string): boolean {
  const query = route.split('?')[1] || '';
  return new URLSearchParams(query).get(INSTALL_PARAM) === '1';
}

/** The link without its scheme, as people read and type it. */
export function displayLink(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

/** The phone's share sheet (WhatsApp, Telegram, Messages) when there is one, otherwise the clipboard. */
export async function shareLink(data: { title: string; text: string; url: string }): Promise<ShareOutcome> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled';
      // Any other refusal (no user gesture, blocked by policy): fall back to copying.
    }
  }
  return (await copyToClipboard(data.url)) ? 'copied' : 'failed';
}
