import {useWalletTotals} from '../../lib/useWalletTotals';
import React from 'react';
import { organizerBillingApi } from '../../lib/organizer-billing-api';
import { credits } from '../ClubCoupons';
import { useI18n } from '../../lib/i18n';
import { useApp } from '../../lib/store';
import { Avatar } from '../Avatar';
import { ACCOUNT_ROWS, PROMO_ROWS, QUICK_TILES, accountIdentity, type HubTarget } from '../../lib/accountHub';
import { oceanRank } from '../../lib/oceanRank';
import { SIGN_UP_ROUTE } from '../../lib/entryRoute';
import { OceanRankStrip } from '../ocean/OceanRankStrip';
import { playMoneyUnits } from '../../lib/walletTotals';
import { HubIcon } from './HubIcons';
import { ProfileRoleGuide } from '../ProfileRoleGuide';
import { appLocale } from '../../lib/appLocale';
import { ClubChipBadge } from '../ClubChipBadge';

/**
 * Phone My Page (mobile reference M01–M03): who you are, your wallet with a Cashier button,
 * a row of quick tiles, your promotions, then the account list. Each entry opens a My Page pane
 * or another page; the hub itself holds no state.
 */
export function MobileAccountHub({ onOpen }: { onOpen: (tab: string) => void }) {
  const { t } = useI18n();
  const { user, navigate, dmUnread, logout } = useApp();
  const totals=useWalletTotals(true,Boolean(user && !user.is_guest));
  const shown=(n:number|null)=>n===null?'—':n.toLocaleString(appLocale());
  const go = (target: HubTarget) => ('tab' in target ? onOpen(target.tab) : navigate(target.route));

  if (!user) {
    return (
      <div className="ma">
        <section className="ma-guest">
          <Avatar name="Guest" size={72} />
          <b>Play as yourself</b>
          <p>Log in to keep your chips, missions and hand history on every device.</p>
          <button type="button" className="ma-cta" onClick={() => navigate('/login')}>Log in or join</button>
        </section>
      </div>
    );
  }

  const rank = oceanRank(user.ocean_points);
  const identity = accountIdentity(user);
  const signOut = async () => {
    if (identity.signOutWarning && !window.confirm(t(identity.signOutWarning))) return;
    await logout();
    navigate('/login');
  };
  return (
    <div className="ma">
      <section className="ma-profile">
        <button type="button" className="ma-avatar" aria-label="Edit game profile" onClick={() => onOpen('overview')}>
          <Avatar name={user.nick} src={user.avatar} size={68} />
          <i aria-hidden="true">✎</i>
        </button>
        <div className="ma-who">
          <b translate="no">{user.nick}</b>
          <span className={identity.guest ? 'ma-chip ma-chip-guest' : 'ma-chip'}>{identity.badge}</span>
        </div>
      </section>
      <OceanRankStrip rank={rank} onOpen={() => navigate('/rewards')} />

      {identity.upgradeCopy && (
        <section className="ma-upgrade" aria-label="Create an account">
          <p>{identity.upgradeCopy}</p>
          <button type="button" className="ma-cta" onClick={() => navigate(SIGN_UP_ROUTE)}>Create free account</button>
        </section>
      )}

      <section className="ma-wallet" aria-label="My Wallet">
        <div className="ma-wallet-top">
          <span>My Wallet</span>
          <button type="button" onClick={() => onOpen('wallet')}>Details ›</button>
        </div>
        <div className="ma-balance">
          <b>{playMoneyUnits(user.balance).toLocaleString(appLocale())}</b>
          <small>Play Money · free chips, no cash value</small>
        </div>
        <div className="ma-wallet-row">
          <span>
            <small>Cash Chips</small>
            {totals.cashChipBalances && totals.cashChipBalances.some((row) => row.balance > 0) ? (
              <span className="ccb-pill-list">
                {totals.cashChipBalances.filter((row) => row.balance > 0).map((row) => (
                  <span key={row.organizer_id} className="ccb-pill" title={`${row.organizer_name || `Club #${row.organizer_id}`}: ${row.balance.toLocaleString(appLocale())} Cash Chips`}>
                    <ClubChipBadge badge={row.badge} organizerId={row.organizer_id} clubName={row.organizer_name} size={16} />
                    <span>{row.balance.toLocaleString(appLocale())}</span>
                  </span>
                ))}
              </span>
            ) : (
              shown(totals.cashChips)
            )}
          </span>
          <span><small>Tickets</small>{(user.tickets ?? 0).toLocaleString(appLocale())}</span>
          <span><small>Diamonds</small>{shown(totals.diamonds)}</span>
        </div>
        {!user.is_guest && <CreditLink key={user.id} />}
        <button type="button" className="ma-cashier" onClick={() => navigate('/cashier')}>Cashier</button>
      </section>

      <nav className="ma-tiles" aria-label="Quick links">
        {QUICK_TILES.map((t) => (
          <button key={t.key} type="button" onClick={() => go(t.target)}>
            <span className="ma-tile-ico"><HubIcon name={t.icon} />{t.key === 'messages' && dmUnread > 0 && <i className="ma-badge">{dmUnread > 9 ? '9+' : dmUnread}</i>}</span>
            {t.label}
          </button>
        ))}
      </nav>

      <section className="ma-section" aria-labelledby="ma-promos">
        <h2 id="ma-promos">My Promotions</h2>
        <div className="ma-list">
          {PROMO_ROWS.map((r) => (
            <button key={r.key} type="button" className="ma-row ma-promo" onClick={() => go(r.target)}>
              <span className="ma-thumb" style={{ backgroundImage: `url(${r.art})` }} aria-hidden="true" />
              <span className="ma-row-copy"><b>{r.label}</b><small>{r.sub}</small></span>
              <i aria-hidden="true">›</i>
            </button>
          ))}
        </div>
      </section>

      <ProfileRoleGuide />
      <section className="ma-section" aria-labelledby="ma-account">
        <h2 id="ma-account">Account</h2>
        <div className="ma-list">
          {ACCOUNT_ROWS.map((r) => (
            <button key={r.key} type="button" className="ma-row" onClick={() => go(r.target)}>
              <span className="ma-row-ico"><HubIcon name={r.icon} /></span>
              <span className="ma-row-copy"><b>{r.label}</b></span>
              <i aria-hidden="true">›</i>
            </button>
          ))}
          <button type="button" className="ma-row ma-signout" onClick={() => void signOut()}>
            <span className="ma-row-copy"><b>{identity.signOutLabel}</b></span>
          </button>
        </div>
      </section>
      <p className="p-legal">18+ · Demo and organizer balances stay separate</p>
    </div>
  );
}

function CreditLink() {
  const { navigate } = useApp();
  const [balance,setBalance] = React.useState<number>();
  React.useEffect(() => {
    let current = true;
    organizerBillingApi.wallet().then(data => {
      if (current) setBalance(data.balance_cents);
    }).catch(() => { /* Keep the wallet accessible if the preview fails. */ });
    return () => { current = false; };
  },[]);
  return <button type="button" className="ma-credit-link" onClick={() => navigate('/credits')}>
    OpenPlayers Credits <b>{balance === undefined ? 'View' : credits(balance)} ›</b>
  </button>;
}
