import {useCallback,useEffect,useRef,useState} from 'react';
import {organizerChipsApi} from './organizer-chips-api';
import {loadDiamondAccount} from '../components/Diamonds';
import {totalBalance} from './walletTotals';

/** Cash Chips and Diamonds live per organizer; show null while their totals are unknown. */
export function useWalletTotals(open: boolean, signedIn: boolean) {
  const [totals, setTotals] = useState<{ cashChips: number | null; diamonds: number | null }>({ cashChips: null, diamonds: null });
  const generation = useRef(0);
  const reload = useCallback(async () => {
    if (!open) return;
    const current = ++generation.current;
    if (!signedIn) { setTotals({ cashChips: 0, diamonds: 0 }); return; }
    const [cashChips, diamonds] = await Promise.all([
      organizerChipsApi.mine().then(account => totalBalance(account.balances)).catch(() => null),
      loadDiamondAccount().then(account => totalBalance(account.balances)).catch(() => null),
    ]);
    if (current === generation.current) setTotals({ cashChips, diamonds });
  }, [open, signedIn]);
  useEffect(() => {
    void reload();
    return () => { generation.current++; };
  }, [reload]);
  return { ...totals, reload };
}
