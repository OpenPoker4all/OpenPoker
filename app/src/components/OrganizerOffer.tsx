// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { appLocale } from '../lib/appLocale';
import { organizerBillingApi, type OrganizerBillingConfig } from '../lib/organizer-billing-api';
import '../organizer-workspace.css';

const usd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);
const EXAMPLE_PLAYERS = 40;

/**
 * What a visitor reads before signing up to run a club. Every amount comes from the server that would charge
 * it, so the page cannot promise a price the workspace does not honour. Without those amounts it shows none.
 */
export function OrganizerOffer() {
  const { navigate } = useApp();
  const [config, setConfig] = useState<OrganizerBillingConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    setFailed(false);
    organizerBillingApi.config().then(setConfig).catch(() => setFailed(true));
  };
  useEffect(load, []);
  const signIn = () => navigate('/login?returnTo=organiser');
  const week = config?.organizer_free_week;
  const free = !!week && week.remaining > 0;
  const prices = config?.mode === 'enforce' ? config.tariffs : null;
  const players = config?.ecosystem_tariffs;
  const hours = prices?.cash_hour_tiers ?? [];
  return <section className="ow-workspace oo" aria-label="Run your own poker club">
    <header className="ow-card ow-welcome oo-hero">
      <span className="ow-kicker">FOR ORGANIZERS</span>
      <h1>Run your own poker club</h1>
      <p>Your players play free. You pay for the software that runs your club.</p>
      <div className="ow-actions">
        <button type="button" className="oo-main" onClick={signIn}>{free ? 'Start my free week' : 'Create my club'}</button>
        <button type="button" onClick={() => navigate('/organizers')}>See clubs</button>
      </div>
      {free && <p className="oo-week"><strong>{`${week.days} days free, no payment needed.`}</strong> <span>{`${week.remaining} of ${week.limit} free weeks left`}</span></p>}
      <small>Sign in to open this workspace. Play Money games remain free.</small>
    </header>
    <div className="ow-grid">
      <article className="ow-card"><h2>Your own club page</h2><p>Choose the name, the welcome message and who may join. Your players find your games there.</p></article>
      <article className="ow-card"><h2>Tournaments and tables</h2><p>Set the start time, blinds and number of players. Share one link and the game deals itself.</p></article>
      <article className="ow-card"><h2>Free for your players</h2><p>Members and invited players can enter a free tournament without chips or tickets. Club chips have no cash value.</p></article>
    </div>
    <section className="ow-card" aria-labelledby="oo-prices">
      <h2 id="oo-prices">What you pay</h2>
      {!config ? failed ? <p role="alert">Prices could not be loaded. <button type="button" onClick={load}>Try again</button></p> : <p role="status">Loading prices…</p>
        : !prices ? <p>This installation does not charge for hosting.</p> : <>
          <table className="oo-prices"><tbody>
            <tr><th scope="row">Membership</th><td><b>{usd(prices.membership)}</b> <span>a month</span></td></tr>
            <tr><th scope="row">Tournament</th><td><b>{usd(prices.tournament_setup)}</b> <span>to create</span>{players && <><br /><b>{usd(players.tournament_player_cents)}</b> <span>for each player who starts</span><br /><b>{usd(players.tournament_player_volume_cents)}</b> <span>{`each from ${players.tournament_player_volume_threshold} players`}</span></>}</td></tr>
            <tr><th scope="row">Cash table</th><td><b>{usd(prices.cash_setup)}</b> <span>to create</span>{hours.length > 0 && <><br /><b>{usd(hours[0].cents)}</b> <span>for an hour of play, falling with use to</span> <b>{usd(hours[hours.length - 1].cents)}</b></>}</td></tr>
            <tr><th scope="row">Spin &amp; Go table</th><td><b>{usd(prices.spin_setup)}</b> <span>to create</span></td></tr>
            <tr><th scope="row">New start time</th><td><b>{usd(prices.reschedule)}</b> <span>for each change</span></td></tr>
          </tbody></table>
          {players && <p className="oo-example"><span>{`Example: a tournament that starts with ${EXAMPLE_PLAYERS} players costs`}</span> <b>{usd(prices.tournament_setup + EXAMPLE_PLAYERS * players.tournament_player_cents)}</b></p>}
        </>}
    </section>
    <section className="ow-card">
      <h2>How it works</h2>
      <ol className="ow-steps">
        <li>{free ? 'Create an account and start your free week.' : 'Create an account and activate your membership.'}</li>
        <li>Name your club and choose who may join.</li>
        <li>Create a tournament and share its link with your players.</li>
        <li>Watch it live, then read the final standings.</li>
      </ol>
    </section>
    {prices && <section className="ow-card">
      <h2>Good to know before you pay</h2>
      <ul className="ow-steps">
        <li>You add service credits through NervixPay. A person checks each payment before the credits appear.</li>
        <li>Renewal is off until you turn it on.</li>
        <li>You confirm each creation fee first. Player fees are charged when a tournament starts, and table hours while a table runs.</li>
        <li>Cancel a tournament before it starts and its creation fee comes back as credits.</li>
      </ul>
      <p>Just testing? <a href="#/?host=tournament">Host a free Play Money tournament</a></p>
    </section>}
  </section>;
}
