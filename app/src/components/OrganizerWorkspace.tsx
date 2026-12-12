import { Diamonds } from './Diamonds';
import { NervixPayConnection } from './NervixPayConnection';
import { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { OrganizerBilling } from './OrganizerBilling';
import { OrganizerChips } from './OrganizerChips';
import { OrganizerClubHome } from './OrganizerClubHome';
import { ClubCreditPrice } from './ClubCreditPrice';
import { OrganizerSuperAdminBanner } from './OrganizerSuperAdminBanner';
import '../organizer-workspace.css';

import {ClubLibrary,ClubPayments,ClubServices} from './ClubLibrary';

const TABS = [
  ['club-overview','Club overview','Choose plugins for your public casino and review your purchases.'],
  ['how-it-works', 'How it works', 'A clear path from your first setup to your first game.'],
  ['transfers', 'Transfers', 'Send Cash Chips and tickets within the right organizer economy.'],
  ['nervixpay', 'NervixPay', 'Fund platform services and keep track of your payment receipts.'],
  ['management', 'Management', 'Manage your membership and plan the next step for your community.'],
  ['my-tables', 'My Tables', 'Create games, control active hours and manage your existing tables.'],
  ['my-casino', 'My Casino', 'Your public poker home, club identity and member requests.'],
] as const;
type Tab = typeof TABS[number][0];

export function OrganizerWorkspace({ userId }: { userId: number }) {
  const { route, navigate } = useApp();
  const requested = new URLSearchParams(route.split('?')[1]).get('tab');
  const tab: Tab = TABS.find(([key]) => key === requested)?.[0] || 'club-overview';
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set([tab]));
  useEffect(() => { setVisited(current => new Set([...current, tab])); }, [tab]);
  const go = (next: Tab) => navigate(`/organiser?tab=${next}`);
  const selected = TABS.find(([key]) => key === tab)!;
  const billingTab = tab === 'nervixpay' ? 'funding' : tab === 'my-tables' ? 'resources' : 'membership';
  const createGames = <div className="ow-actions"><button onClick={() => navigate('/?host=cash&economy=organizer')}>Create cash table</button><button onClick={() => navigate('/?host=tournament&economy=organizer')}>Create tournament</button><button onClick={() => navigate('/?host=spin&economy=organizer')}>Create Spin &amp; Go</button></div>;
  return <section className="ow-workspace" aria-label="Organizer workspace">
    <nav className="ow-tabs" aria-label="Organizer sections">{TABS.map(([key, label]) => <a key={key} href={`#/organiser?tab=${key}`} aria-current={tab === key ? 'page' : undefined}>{label}</a>)}</nav>
    <header className="ow-heading"><span>YOUR ORGANIZER WORKSPACE</span><h2>{selected[1]}</h2><p>{selected[2]}</p></header>
    {tab === 'club-overview' && <OrganizerSuperAdminBanner userId={userId} onNavigateTab={go} />}
    {tab === 'club-overview' && <><div className="ow-actions"><button onClick={()=>go('management')}>Membership and casino link</button><button onClick={()=>navigate('/marketplace')}>Find plugins</button></div><ClubPayments key={userId}/><ClubServices key={'services-'+userId}/><ClubLibrary key={'club-'+userId} owner={userId}/><div className="ow-actions"><button onClick={()=>go('my-casino')}>Manage members</button><button onClick={()=>go('nervixpay')}>Service credit history</button></div></>}
    {tab === 'how-it-works' && <>
      <section className="ow-card ow-welcome"><span className="ow-kicker">START HERE</span><h3>A home for your players. You stay in control.</h3><p>You can explore every section before becoming an organizer. Browsing this workspace does not buy a membership, start a table or spend credits.</p><button onClick={() => go('management')}>Set up my Organizer account →</button></section>
      <div className="ow-grid" aria-label="Understand your balances">
        <article className="ow-card"><span className="ow-number">01</span><h3>Service credits</h3><p>Your platform budget: membership, game setup and active cash-table hours. Add them through NervixPay, then use them for the service you choose.</p><button onClick={() => go('nervixpay')}>Understand payments →</button></article>
        <article className="ow-card"><span className="ow-number">02</span><h3>Organizer Cash Chips</h3><p>Your community's game chips. Each organizer has a separate balance. Players can use your chips only in your games, never in another organizer's games.</p><button onClick={() => go('transfers')}>Manage chips &amp; tickets →</button></article>
        <article className="ow-card"><span className="ow-number">03</span><h3>Play Money</h3><p>Free practice chips for exploring games and available plugin previews. They are separate from service credits and organizer Cash Chips.</p><button onClick={() => navigate('/')}>Explore free games →</button></article>
      </div>
      <section className="ow-card"><h3>Your first game, step by step</h3><ol className="ow-steps"><li><strong>Activate your membership.</strong> Review the current price in Management. Each purchased month includes 100,000 Cash Chips; renewal is manual.</li><li><strong>Give your community a home.</strong> Set the club name, description and entry policy in My Casino.</li><li><strong>Prepare a service budget.</strong> Keep enough service credits for setup and the first prepaid cash hour. Table charges are separate from chips played at the table.</li><li><strong>Create the right game.</strong> Choose cash, tournament or Spin &amp; Go in My Tables. Check the fee before confirming.</li><li><strong>Welcome your players.</strong> Confirm each player's account ID, then transfer Cash Chips or a matching ticket in Transfers.</li><li><strong>Run, review and pause.</strong> Monitor table status and balances. Pause cash tables when you want future hourly billing to stop.</li></ol></section>
      <section className="ow-card ow-faq"><h3>Good to know before you start</h3><details><summary>How do Cash Chips and tickets work?</summary><p>Wholesale replenishment costs $1 in service credits per 10,000 Cash Chips. This platform supply price does not set the payment arrangement between you and your players. A tournament ticket belongs to a specific tournament and carries the starting stack configured for that event. Tournament playing chips are not a Cash Chip wallet balance.</p></details><details><summary>How do hourly discounts work?</summary><p>Paid cash-table hours accumulate across all your tables for your lifetime. The standard tiers are hours 1–50: $5/hour; 51–100: $4; 101–200: $3; 201–500: $2; 501 onward: $1. Two active tables for one hour use two table-hours. My Tables shows your actual next-hour price. Each hour is charged in advance; pausing does not refund time already paid.</p></details><details><summary>How do rake and prizes work?</summary><p>Cash tables support 2%, 3%, 4% or 5% rake with a per-hand Cash Chip cap. For paid Spin &amp; Go, the winner receives the combined ticket Cash Chips minus the selected rake. Tournament prizes follow that event's configured payout structure. Check the game settings before opening entries.</p></details><details><summary>Does NervixPay automatically pay my players?</summary><p>No. This workspace provides platform service-credit funding. Player buybacks use an explicitly agreed payment and the manual confirmation flow in Transfers. A buyback request locks chips; it does not send money. Keep the actual payment receipt and confirm only after receiving it.</p></details></section>
    </>}
    {tab === 'transfers' && <section className="ow-card"><h3>Send the right chips to the right player</h3><ol><li>Select the organizer economy and check the available balance.</li><li>Confirm the recipient's account ID and enter a whole number of Cash Chips.</li><li>Review the confirmation before sending. For tickets, choose the exact tournament or Spin table.</li></ol><p>Sending Cash Chips does not transfer USD, USDT or USDC. Your players' balances remain separate from every other organizer.</p><details><summary>Buyback status explained</summary><p><strong>Requested:</strong> chips are held while the organizer reviews the agreement. <strong>Reported:</strong> the organizer has supplied payment details; the recipient must verify the money arrived. <strong>Paid:</strong> the recipient confirmed receipt and the chips moved back. Contact Support for a disputed reported payment.</p></details></section>}
    {tab === 'transfers' && <div className="ow-card"><ClubCreditPrice userId={userId} /></div>}
    {(visited.has('transfers') || tab === 'transfers') && <div hidden={tab !== 'transfers'}><OrganizerChips userId={userId} active={tab === 'transfers'} /></div>}
    {tab === 'transfers' && <Diamonds management />}
    {tab === 'nervixpay' && <NervixPayConnection />}
    {tab === 'nervixpay' && <section className="ow-card"><h3>From payment to usable service credits</h3><ol><li>Choose an available top-up below. Your account reference is included in the checkout.</li><li>Check the displayed token, network and exact amount. Complete the payment yourself.</li><li>Keep the order reference and transaction receipt. The operator verifies the receipt before posting credits.</li><li>Refresh your balance. Activate membership or start a table separately, after the credits appear.</li></ol><p>Returning from checkout does not prove payment. If a payment is pending, do not send it again; contact <a href="#/support">Support</a> with your receipt.</p></section>}
    {tab === 'management' && <section className="ow-card"><h3>Your membership is the starting point</h3><p>Review your status and expiry below. Activation and renewal use service credits only after you confirm. Activation creates your casino link. Table setup and hosting hours cost extra.</p><div className="ow-actions"><button onClick={() => go('nervixpay')}>Add service credits</button><button onClick={() => go('my-casino')}>Edit club &amp; manage members</button><button onClick={() => go('my-tables')}>Manage my games</button></div></section>}
    {tab === 'my-tables' && <section className="ow-card"><h3>Choose a game to host</h3><p>Each setup opens a form where you choose the game rules and review the fee before confirming. Existing games and their controls appear below.</p>{createGames}<details><summary>Understand table status and charges</summary><p>Starting a cash table prepays an hour at your current rate. Resuming during an already-paid period is free. Stop the table to prevent future renewals. If service credits run out during a hand, that hand settles and the table pauses before dealing again. Tournament and Spin rescheduling have separate fees shown at confirmation.</p></details><p>Cash rake controls are available on organizer Cash Chip tables. Select 2–5% and a cap in Cash Chips, then save. These settings do not change the platform's hourly rate.</p></section>}
    <div hidden={!['management','nervixpay','my-tables'].includes(tab)}><OrganizerBilling userId={userId} role="organizer" view={billingTab} /></div>
    {(visited.has('my-casino') || tab === 'my-casino') && <div hidden={tab !== 'my-casino'}><OrganizerClubHome userId={userId} active={tab === 'my-casino'} onMembership={() => go('management')} /></div>}
    <footer className="ow-help">Need a hand? <a href="#/support">Contact Support</a>. Share the table or payment reference so the team can find the right record.</footer>
  </section>;
}
