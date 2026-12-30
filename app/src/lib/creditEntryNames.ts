// SPDX-License-Identifier: AGPL-3.0-only
/** What a service credit entry was for, in words an account holder knows. */
export const creditEntryNames: Record<string,string> = {
  promotional_credit:'Promotional coupon', welcome_credit:'Welcome Coupon', house_credit:'First paid Club entry bonus',
  house_credit_reversed:'Entry bonus returned after a refund',
  coupon_credit:'Coupon redeemed', credit_topup:'Credits added',
  credit_refund_reserved:'Refund reserved', credit_refund_cancelled:'Refund cancelled',
  squeeze_3d:'3D Squeeze', setup:'Game setup', setup_refund:'Setup fee returned', cash_hour:'Table hosting',
  table_edit:'Table changes', reschedule:'Schedule change', tournament_entrants:'Tournament entries', chip_pack:'Club chips',
};

export function creditEntryName(kind: string, role?: string | null): string {
  if (kind === 'membership') return role === 'contributor' ? 'Creator membership' : 'Organizer membership';
  return creditEntryNames[kind] ?? kind.replaceAll('_', ' ');
}
