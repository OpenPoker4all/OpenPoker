import { useCallback, useEffect, useRef, useState } from 'react';
import { organizerChipsApi, type ChipBalance } from './organizer-chips-api';
import { loadDiamondAccount } from '../components/Diamonds';
import { totalBalance } from './walletTotals';

/** Cash Chips and Diamonds live per organizer; show null while their totals are unknown. */
export function useWalletTotals(open: boolean, signedIn: boolean) {
  const [totals, setTotals] = useState<{
    cashChips: number | null;
    cashChipBalances: ChipBalance[] | null;
    diamonds: number | null;
  }>({ cashChips: null, cashChipBalances: null, diamonds: null });
  const generation = useRef(0);
  const reload = useCallback(async () => {
    if (!open) return;
    const current = ++generation.current;
    if (!signedIn) {
      setTotals({ cashChips: 0, cashChipBalances: [], diamonds: 0 });
      return;
    }
    const [chipResult, diamonds] = await Promise.all([
      organizerChipsApi.mine().then(account => account.balances).catch(() => null),
      loadDiamondAccount().then(account => totalBalance(account.balances)).catch(() => null),
    ]);
    if (current === generation.current) {
      setTotals({
        cashChips: chipResult === null ? null : totalBalance(chipResult),
        cashChipBalances: chipResult,
        diamonds,
      });
    }
  }, [open, signedIn]);
  useEffect(() => {
    void reload();
    return () => { generation.current++; };
  }, [reload]);
  return { ...totals, reload };
}
