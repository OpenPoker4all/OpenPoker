const CATEGORY: Record<string, string> = {
  buyin: 'Buy-in', cashout: 'Cash-out', cash_out: 'Cash-out', buy_in: 'Buy-in', bonus: 'Bonus', deposit: 'Deposit',
  withdraw: 'Withdrawal', rake: 'Rake', tournament: 'Tournament', shop: 'Shop',
  tourney_buyin: 'Tournament buy-in', tourney_rebuy: 'Tournament rebuy', tourney_addon: 'Tournament add-on',
  tourney_win: 'Tournament win', tourney_payout: 'Tournament payout', tourney_deal: 'Tournament deal', tourney_refund: 'Tournament refund',
  transfer: 'Transfer', stake: 'Staking', refund: 'Refund',
};

export function transactionLabel(kind: string) {
  if (!kind) return 'Transaction';
  if (Object.hasOwn(CATEGORY, kind)) return CATEGORY[kind];
  return kind.replace(/_/g, ' ').replace(/^./, first => first.toUpperCase());
}
