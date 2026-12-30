import React, { useCallback, useRef, useEffect, useState } from 'react';
import { api, type MyTicket } from '../../lib/api';
import {playMoney} from '../../lib/tournamentMoney';
import {useWalletTotals} from '../../lib/useWalletTotals';
import { useApp } from '../../lib/store';
import { sound } from '../../lib/sound';
import { appLocale } from '../../lib/appLocale';
import { ClubChipBadge } from '../ClubChipBadge';

/** My Wallet (reference 040): the four balances, ticket row and refresh. */
export function WalletPane() {
  const { user, refreshUser, navigate, toast } = useApp();
  const totals=useWalletTotals(true,Boolean(user && !user.is_guest));
  const shown=(n:number|null)=>n===null?'—':n.toLocaleString(appLocale());
  const [busy, setBusy] = useState(false);
  const [tickets, setTickets] = useState<MyTicket[]>([]);
  const signedIn = Boolean(user && !user.is_guest);
  const [ticketError, setTicketError] = useState(false);
  const ticketRequest = useRef(0);
  const loadTickets = useCallback(async () => {
    const request = ++ticketRequest.current;
    if (!signedIn) return true;
    try {
      const result = await api.myTickets();
      if (request !== ticketRequest.current) return false;
      setTickets(result.tickets.filter(t => t.state === 'issued'));
      setTicketError(false);
      return true;
    } catch {
      if (request === ticketRequest.current) {
        setTickets([]);
        setTicketError(true);
      }
      return false;
    }
  }, [signedIn]);
  useEffect(() => {
    setTickets([]);
    setTicketError(false);
    void loadTickets();
    return () => { ticketRequest.current++; };
  }, [loadTickets, user?.id, user?.tickets]);

  const refresh = async () => {
    setBusy(true);
    try {
      const [loaded] = await Promise.all([loadTickets(), refreshUser(), totals.reload()]);
      if (!loaded) return;
      sound.play('coin', { volume: .35 });
      toast({ kind: 'info', title: 'Wallet refreshed' });
    } finally { setBusy(false); }
  };

  const cards = [
    { key:'play',label:'Play Money',value:playMoney(user?.balance ?? 0),accent:'gold' },
    { key:'chips',label:'Cash Chips',value:shown(totals.cashChips),accent:'gold' },
    { key:'diamonds',label:'Diamonds',value:shown(totals.diamonds),accent:'violet' },
  ];

  return (
    <div className="wallet">
      <header className="mpp-intro wallet-intro">
        <p className="account-eyebrow">YOUR BALANCES</p>
        <h2>My wallet</h2>
        {totals.diamondsOpen && <p className="wallet-note">Play Money is free for practice. Cash Chips belong to your organizers. Request Diamonds from your organizer.</p>}
        <button type="button" className="wallet-refresh" onClick={refresh} disabled={busy}>
          <span aria-hidden="true">↻</span> {busy ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      <div className="wallet-cards">
        {cards.map((c) => (
          <div key={c.key} className={'wallet-card wallet-' + c.accent}>
            <span className="wallet-label">{c.label} <i aria-hidden="true">i</i></span>
            {c.key === 'chips' && totals.cashChipBalances && totals.cashChipBalances.some((row) => row.balance > 0) ? (
              (() => {
                const positive = totals.cashChipBalances.filter((row) => row.balance > 0);
                if (positive.length === 1) {
                  const only = positive[0];
                  return (
                    <div className="ccb-club-label" title={`${only.organizer_name || `Club #${only.organizer_id}`}: ${only.balance.toLocaleString(appLocale())} Cash Chips`}>
                      <ClubChipBadge badge={only.badge} organizerId={only.organizer_id} clubName={only.organizer_name} size={20} />
                      <b>{only.balance.toLocaleString(appLocale())}</b>
                    </div>
                  );
                }
                return (
                  <div className="ccb-pill-list">
                    {positive.map((row) => (
                      <span key={row.organizer_id} className="ccb-pill" title={`${row.organizer_name || `Club #${row.organizer_id}`}: ${row.balance.toLocaleString(appLocale())} Cash Chips`}>
                        <ClubChipBadge badge={row.badge} organizerId={row.organizer_id} clubName={row.organizer_name} size={18} />
                        <span className="ccb-pill-club">{row.organizer_name || `Club #${row.organizer_id}`}</span>
                        <b>{row.balance.toLocaleString(appLocale())}</b>
                      </span>
                    ))}
                  </div>
                );
              })()
            ) : (
              <b>{c.value}</b>
            )}
            {c.key === 'diamonds' && (
              <button type="button" className="wallet-chip-btn" onClick={() => navigate('/marketplace')}>Marketplace</button>
            )}
          </div>
        ))}
      </div>

      {ticketError && <p role="alert">Ticket details unavailable. Select Refresh to try again.</p>}
      <div className="wallet-ticket">
        <span className="wallet-ticket-label">Ticket <i aria-hidden="true">i</i></span>
        <b>{user?.tickets ?? 0}</b>
        <button type="button" className="wallet-ticket-link" onClick={() => navigate('/marketplace')}>Marketplace</button>
      </div>
      {tickets.length > 0 && (
        <ul className="wallet-ticket-list" aria-label="My tickets">
          {tickets.map(t => (
            <li key={t.id}>
              <span>{t.kind === 'seat' ? `Seat · ${t.targetName ?? 'Tournament'}` : `Value ticket · ${playMoney(t.value ?? 0)}`}</span>
              {t.expiresAt && <small>Expires {new Date(t.expiresAt).toLocaleDateString(appLocale())}</small>}
            </li>
          ))}
        </ul>
      )}

      <div className="wallet-actions">
        <button type="button" className="wallet-action" onClick={() => navigate('/cashier')}>Cashier &amp; transactions</button>
        <button type="button" className="wallet-action" onClick={() => navigate('/rewards')}>Daily freebie</button>
      </div>

      <p className="wallet-note">Play Money has no cash value. Cash Chips and Diamonds are tracked separately for each organizer.</p>
    </div>
  );
}
