type Decision = { resolution: 'paid' | 'refund'; label: string; success: string };

export function buybackActions(row: { state: string; processing_at?: string | null }): Decision[] {
  if (row.state === 'reported' || row.state === 'disputed') {
    return [
      { resolution: 'paid', label: 'Confirm paid', success: 'Buyback confirmed paid' },
      { resolution: 'refund', label: 'Return chips', success: 'Buyback returned' },
    ];
  }
  if (row.state === 'requested' && row.processing_at) {
    return [{ resolution: 'refund', label: 'Refund accepted buyback', success: 'Buyback refunded' }];
  }
  return [];
}
