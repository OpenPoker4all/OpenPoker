// SPDX-License-Identifier: AGPL-3.0-only
import { ReactNode } from 'react';
import type { AdminAttention } from '../../lib/admin-owner-api';
import { waitingTotal } from '../../lib/adminForms';

const NOT_READ = 'This count could not be read. Open the area to check it.';

/** One waiting count. An unreadable count shows "?" and stands out: it must not look like an empty queue. */
export function AttentionPill({ count, onOpen, children }: { count: number | null; onOpen: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`admin-attn-pill${count === 0 ? '' : ' is-alert'}`} title={count === null ? NOT_READ : undefined} onClick={onOpen}>
      <b>{count ?? '?'}</b> {children}
    </button>
  );
}

/** Everything waiting for the owner. `children` is the support pill, whose count the console keeps itself. */
export function AdminAttentionBar({ attention, onOpen, children }: { attention: AdminAttention; onOpen: (section: string) => void; children: ReactNode }) {
  const a = attention;
  return (
    <div className="admin-attention-bar" aria-label="Owner Attention Queue">
      <span className="admin-attention-title">Owner Attention Queue</span>
      <AttentionPill count={a.openReports} onOpen={() => onOpen('reports')}>Open reports</AttentionPill>
      {children}
      <AttentionPill count={a.pendingMarketplaceRequests} onOpen={() => onOpen('marketplace')}>Marketplace requests</AttentionPill>
      <AttentionPill count={waitingTotal(a.pendingCreatorSubmissions, a.pendingPublishers)} onOpen={() => onOpen('creators')}>Creator reviews</AttentionPill>
      <AttentionPill count={waitingTotal(a.paymentReviewOrders, a.clubRefundReviewOrders, a.clubPaymentReviews, a.erroredNervixPayConnections)} onOpen={() => onOpen('nervixpay')}>NervixPay &amp; orders</AttentionPill>
      <AttentionPill count={a.pendingClubMembers} onOpen={() => onOpen('organizers')}>Club requests ({a.activeOrganizers ?? '?'} clubs)</AttentionPill>
      <AttentionPill count={a.clubsEnding ?? 0} onOpen={() => onOpen('organizers')}>Clubs about to stop</AttentionPill>
      <AttentionPill count={a.finishedCampaigns} onOpen={() => onOpen('banners')}>Finished promotions</AttentionPill>
      <AttentionPill count={waitingTotal(a.unexplainedCloses, a.openApprovals)} onOpen={() => onOpen('close')}>Daily close</AttentionPill>
      <AttentionPill count={waitingTotal(a.openAppeals, a.fairPlaySignals)} onOpen={() => onOpen('fairplay')}>Fair play</AttentionPill>
      <AttentionPill count={a.staffReviews ?? 0} onOpen={() => onOpen('team')}>Staff to check</AttentionPill>
      <AttentionPill count={a.stuckFlowsTotal} onOpen={() => onOpen('stuck')}>Stuck flows</AttentionPill>
      <AttentionPill count={waitingTotal(a.activeBlackjackHands, a.activeCrashRounds)} onOpen={() => onOpen('casino')}>Live casino rounds</AttentionPill>
    </div>
  );
}
