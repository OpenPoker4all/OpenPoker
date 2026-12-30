// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import { diamondRequest, loadDiamondAccount, type DiamondAccount } from './diamonds-api';

/** A signed-in person's Diamonds, and one action at a time on them. */
export function useDiamonds(userId: number | undefined) {
  const [account, setAccount] = useState<DiamondAccount | null>(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const working = useRef(false), current = useRef(userId);
  // The same order keeps its key until it succeeds, so sending it again after a lost answer never moves anything twice.
  const keys = useRef(new Map<string, string>());
  current.current = userId;

  const load = useCallback(async () => {
    if (!userId) { setAccount(null); return; }
    const next = await loadDiamondAccount();
    if (current.current === userId) setAccount(next);
  }, [userId]);
  useEffect(() => { setAccount(null); setError(''); setNotice(''); load().catch(e => setError(e.message)); }, [load]);

  const run = async (work: () => Promise<unknown>, success: string) => {
    if (working.current) return;
    working.current = true; setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(success); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); }
    finally { working.current = false; setBusy(false); }
  };
  const send = (path: string, body: object, success: string) => run(() => diamondRequest(path, body), success);
  const order = (path: string, body: object, success: string) => run(async () => {
    const terms = path + JSON.stringify(body), key = keys.current.get(terms) ?? crypto.randomUUID();
    keys.current.set(terms, key);
    await diamondRequest(path, { ...body, key });
    keys.current.delete(terms);
  }, success);
  return { account, error, notice, busy, send, order, refresh: () => run(load, '') };
}
export type Diamonds = ReturnType<typeof useDiamonds>;
