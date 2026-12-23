import { useEffect, useState } from 'react';
import { marketplaceApi, type PublisherAccount } from './marketplace-api';

/** Sent when the publisher profile was registered or reloaded, so other panels on the page follow it. */
export const PUBLISHER_CHANGED_EVENT = 'publisher-changed';
const REFRESH_ON = [PUBLISHER_CHANGED_EVENT, 'membership-paid', 'welcome-redeemed'];

/** The signed-in creator's membership, publisher status and sales. Follows changes made elsewhere on the page. */
export function useCreatorAccount(userId: number) {
  const [account, setAccount] = useState<PublisherAccount | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let request = 0;
    setAccount(null); setError('');
    const load = () => {
      const mine = ++request;
      marketplaceApi.publisher()
        .then((next) => { if (mine === request) { setAccount(next); setError(''); } })
        .catch((failure: unknown) => {
          if (mine !== request) return;
          setAccount(null);
          setError(failure instanceof Error ? failure.message : 'Your Creator account could not be loaded.');
        });
    };
    load();
    for (const event of REFRESH_ON) window.addEventListener(event, load);
    return () => { request = -1; for (const event of REFRESH_ON) window.removeEventListener(event, load); };
  }, [userId]);
  return { account, error };
}
