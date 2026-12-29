// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');

/** Loads once and again on request. Only the newest answer counts, and a failed reload keeps what is shown. `read` must be stable. */
export function useLoaded<T>(read: () => Promise<T>): { data: T | null; error: string; reload: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await read();
      if (turn === latest.current) { setData(next); setError(''); }
    } catch (e: unknown) { if (turn === latest.current) setError(errorText(e)); }
  }, [read]);
  useEffect(() => { void reload(); return () => { latest.current += 1; }; }, [reload]);
  return { data, error, reload };
}
