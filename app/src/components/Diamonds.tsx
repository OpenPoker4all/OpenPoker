// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { appLocale } from '../lib/appLocale';
import type { DiamondDeal, DiamondMovement, DiamondOffer } from '../lib/diamonds-api';
import { cashChips } from '../lib/organizer-chips-api';
import { useDiamonds, type Diamonds } from '../lib/useDiamonds';

const MAX_QUANTITY = 10_000, MAX_CHIPS = 9_000_000_000;
type DealKind = 'requests' | 'buybacks';
const STATE = { requested: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
const MOVEMENT: Record<DiamondMovement['kind'], string> = { stock_purchase: 'Bought into stock', sale: 'Sold', buyback: 'Bought back' };
const isOpen = (deal: DiamondDeal) => deal.state === 'requested';
const diamonds = (count: number) => `${count.toLocaleString(appLocale())} ${count === 1 ? 'Diamond' : 'Diamonds'}`;
const wholeNumber = (text: string, max: number) => { const value = Number(text); return Number.isSafeInteger(value) && value >= 1 && value <= max ? value : 0; };

function Messages({ error, notice }: Pick<Diamonds, 'error' | 'notice'>) {
  return <>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}</>;
}

/** A number of Diamonds, what it comes to, and the button that sends it. */
function QuantityForm({ label, price, button, max = MAX_QUANTITY, busy, onSend }: { label: string; price: number; button: string; max?: number; busy: boolean; onSend: (quantity: number, total: number) => void }) {
  const [text, setText] = useState('1');
  const quantity = wholeNumber(text, Math.min(max, MAX_QUANTITY)), total = quantity * price, valid = quantity > 0 && total <= MAX_CHIPS;
  return <form aria-label={button} onSubmit={e => { e.preventDefault(); if (valid) onSend(quantity, total); }}>
    <label>{label}<input className="admin-input" type="number" inputMode="numeric" min="1" max={Math.min(max, MAX_QUANTITY)} step="1" required value={text} onChange={e => setText(e.target.value)} /></label>
    <p>{valid ? `Total: ${cashChips(total)}` : quantity ? `The total can be at most ${cashChips(MAX_CHIPS)}.` : `Enter a whole number from 1 to ${Math.min(max, MAX_QUANTITY).toLocaleString(appLocale())}.`}</p>
    <button className="mp-button mp-button-primary" disabled={busy || !valid}>{button}</button>
  </form>;
}

/** Open deals first; the finished ones stay below as a record. */
function Deals({ kind, title, deals, organizer, canApprove = false, busy, send }: { kind: DealKind; title: string; deals: DiamondDeal[]; organizer: boolean; canApprove?: boolean } & Pick<Diamonds, 'busy' | 'send'>) {
  if (!deals.length) return null;
  const act = (deal: DiamondDeal, action: 'approve' | 'reject' | 'cancel') => {
    const total = cashChips(deal.totalCashChips), count = diamonds(deal.quantity);
    if (action === 'approve' && !window.confirm(kind === 'requests'
      ? `Sell ${count} to ${deal.userName} for ${total}? The Diamonds leave your stock.`
      : `Buy ${count} back from ${deal.userName} for ${total}? The Cash Chips leave your wallet.`)) return;
    void send(`/${kind}/${encodeURIComponent(deal.id)}/${action}`, {}, action === 'approve' ? 'Approved. Diamonds and Cash Chips have moved.' : 'Closed. Nothing moved.');
  };
  const actions = !organizer ? ['cancel'] as const : canApprove ? ['approve', 'reject'] as const : ['reject'] as const;
  return <><h4>{title}</h4>{[...deals].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a))).map(deal => <article className="diamond-request" key={deal.id}>
    <strong>{organizer ? `${deal.userName} · ` : ''}{diamonds(deal.quantity)}</strong><p>{cashChips(deal.totalCashChips)} · {STATE[deal.state]}</p>
    {isOpen(deal) && <div className="ow-actions">{actions.map(action => <button type="button" className="mp-button mp-button-secondary" key={action} disabled={busy} onClick={() => act(deal, action)}>{{ approve: 'Approve', reject: 'Reject', cancel: 'Cancel' }[action]}</button>)}</div>}
  </article>)}</>;
}

function PriceForm({ offer, suggested, busy, send }: { offer?: DiamondOffer; suggested: number | null } & Pick<Diamonds, 'busy' | 'send'>) {
  const [price, setPrice] = useState(String(offer?.priceCashChips ?? '')), [buyback, setBuyback] = useState(String(offer?.buybackPriceCashChips ?? ''));
  return <form aria-label="Diamond prices" onSubmit={e => { e.preventDefault(); void send('/offers', { priceCashChips: Number(price), buybackPriceCashChips: buyback.trim() ? Number(buyback) : null }, 'Prices saved. Open requests and offers keep the price they were made at.'); }}>
    <label>You sell one Diamond for, in your Cash Chips<input className="admin-input" type="number" inputMode="numeric" min="1" max={MAX_CHIPS} step="1" required value={price} onChange={e => setPrice(e.target.value)} />
      <small>{suggested ? `$1 suggested: ${cashChips(suggested)}` : '$1 suggested, in your own currency'}</small></label>
    <label>You buy one Diamond back for (optional)<input className="admin-input" type="number" inputMode="numeric" min="1" max={MAX_CHIPS} step="1" value={buyback} onChange={e => setBuyback(e.target.value)} />
      <small>Leave it empty if you do not buy Diamonds back.</small></label>
    <button className="mp-button mp-button-primary" disabled={busy}>Save prices</button>
  </form>;
}

/** Everything an organizer does with Diamonds: the statement, stock, prices, player requests and history. */
export function OrganizerDiamonds({ userId }: { userId: number }) {
  const state = useDiamonds(userId), { account, busy, send, order } = state;
  if (!account) return state.error ? <section className="ow-card diamond-workspace"><Messages {...state} /><button type="button" className="mp-button mp-button-secondary" disabled={busy} onClick={() => void state.refresh()}>Try again</button></section> : null;
  const requests = account.requests.filter(deal => deal.organizerId === userId), buybacks = account.buybacks.filter(deal => deal.organizerId === userId);
  const { enabled, organizer, stockCostCashChips, useNotice } = account, open = [...requests, ...buybacks].some(isOpen);
  const added = enabled && Boolean(organizer?.plugin.added), terms = organizer?.plugin.terms;
  if (!open && !added) return null;
  const trading = added && Boolean(terms?.accepted), offer = account.offers.find(item => item.organizerId === userId);
  const shown = (deals: DiamondDeal[]) => added ? deals : deals.filter(isOpen);
  return <section className="ow-card diamond-workspace" aria-label="Diamond management">
    <span className="mp-eyebrow">DIAMOND PLUG-IN</span><h3>Sell Diamonds to your players</h3>
    <Messages {...state} />
    {!added && <p>The Diamond plug-in is off for your club. You can still reject open requests.</p>}
    {added && terms && !terms.accepted && <div className="diamond-terms"><h4>Please read the new statement</h4><p>{terms.text}</p>
      <button type="button" className="mp-button mp-button-primary" disabled={busy} onClick={() => void send('/plugin', { version: terms.version }, 'Accepted.')}>I accept</button></div>}
    {trading && organizer && <>
      <h4>Your stock</h4><p><strong className="diamond-stock">{diamonds(organizer.stock)}</strong></p>
      <p>Each Diamond costs you {cashChips(stockCostCashChips)}: $0.95 for a Diamond worth $1. The chips come from your own wallet and are burned.</p>
      <p><strong>{useNotice}</strong></p>
      <QuantityForm label="Diamonds to buy" price={stockCostCashChips} button="Buy stock" busy={busy} onSend={(quantity, total) => {
        if (window.confirm(`Buy ${diamonds(quantity)} for ${cashChips(total)}? These chips are burned and cannot be returned.`)) void order('/stock', { quantity }, 'The Diamonds are in your stock.');
      }} />
      <h4>Your prices</h4><PriceForm key={`${offer?.priceCashChips}:${offer?.buybackPriceCashChips}`} offer={offer} suggested={organizer.suggestedPriceCashChips} busy={busy} send={send} />
      {!requests.length && !buybacks.length && <p>No player requests yet.</p>}
    </>}
    <Deals kind="requests" title="Players who want to buy" deals={shown(requests)} organizer canApprove={trading} busy={busy} send={send} />
    <Deals kind="buybacks" title="Players who want to sell back" deals={shown(buybacks)} organizer canApprove={trading} busy={busy} send={send} />
    {trading && organizer && organizer.history.length > 0 && <details><summary>History</summary><ul className="diamond-history">{organizer.history.map(item => <li key={item.id}>
      <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleDateString(appLocale(), { dateStyle: 'medium' })}</time> · {MOVEMENT[item.kind]} · {item.kind !== 'stock_purchase' && `${item.userName} · `}{diamonds(item.quantity)} · {cashChips(item.cashChips)}</li>)}</ul></details>}
    <button type="button" className="mp-button mp-button-secondary" disabled={busy} onClick={() => void state.refresh()}>Refresh Diamonds</button>
  </section>;
}

/** On a club's own page: what its organizer sells and buys back, for a player who belongs to the club. */
export function ClubDiamonds({ organizerId, userId }: { organizerId: number; userId: number }) {
  const state = useDiamonds(userId), { account, busy, send, order } = state;
  if (!account) return null;
  const requests = account.requests.filter(deal => deal.organizerId === organizerId && deal.userId === userId), buybacks = account.buybacks.filter(deal => deal.organizerId === organizerId && deal.userId === userId);
  const offer = account.offers.find(item => item.organizerId === organizerId), balance = account.balances.find(item => item.organizerId === organizerId)?.balance || 0;
  const selling = Boolean(offer);
  if (!selling && ![...requests, ...buybacks].some(isOpen)) return null;
  const shown = (deals: DiamondDeal[]) => selling ? deals : deals.filter(isOpen);
  const name = offer?.organizerName ?? [...requests, ...buybacks][0]?.organizerName;
  const terms = (price: number) => ({ organizerId, priceCashChips: price });
  return <section className="ow-card diamond-workspace club-diamonds" aria-label="Diamonds">
    <span className="mp-eyebrow">DIAMOND PLUG-IN</span><h3>Sold by {name}</h3>
    <Messages {...state} />
    {!selling && <p>This club does not trade Diamonds at the moment. You can still cancel an open request.</p>}
    {selling && <p>You have <strong>{diamonds(balance)}</strong> from this club.</p>}
    {offer && <>
      <p>One Diamond costs {cashChips(offer.priceCashChips)}. Your chips move only when {name} approves, so keep enough available.</p>
      <p><strong>{account.useNotice}</strong></p>
      <QuantityForm label="Diamonds to buy" price={offer.priceCashChips} button="Request Diamonds" busy={busy} onSend={quantity => void order('/requests', { ...terms(offer.priceCashChips), quantity }, 'Request sent. Nothing moves until it is approved.')} />
      {offer.buybackPriceCashChips ? <p>{name} buys back at {cashChips(offer.buybackPriceCashChips)} each.</p> : <p>{name} does not buy Diamonds back at the moment.</p>}
      {offer.buybackPriceCashChips && balance > 0 && <QuantityForm label="Diamonds to sell back" price={offer.buybackPriceCashChips} button="Offer Diamonds" max={balance} busy={busy} onSend={quantity => void order('/buybacks', { ...terms(offer.buybackPriceCashChips!), quantity }, 'Offer sent. Nothing moves until it is approved.')} />}
    </>}
    <Deals kind="requests" title="Your requests" deals={shown(requests)} organizer={false} busy={busy} send={send} />
    <Deals kind="buybacks" title="Your offers to sell back" deals={shown(buybacks)} organizer={false} busy={busy} send={send} />
    <p><small>{name} sets these prices and is the seller and the buyer. OpenPlayers provides the plug-in software.</small></p>
    <button type="button" className="mp-button mp-button-secondary" disabled={busy} onClick={() => void state.refresh()}>Refresh Diamonds</button>
  </section>;
}
