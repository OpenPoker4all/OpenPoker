import React, { useEffect, useId, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import {
  ENTRIES_CHANGED_EVENT, crownCountdownLabel, crownSeatsLabel, crownStartLabel, crownTournamentPath, pickNetworkCrown, type NetworkCrown,
} from '../lib/crownSpotlight';
import { BrowserSurface, GoldSurfaceLabel, ProtectedImage } from './BrowserSurface';
import './crown-spotlight.css';

const REFRESH_MS = 120_000;
const CLOCK_MS = 30_000;

/** The flagship weekly freeroll, shown on the network lobby so players find it without
 *  knowing the Club first. Renders nothing until a published edition exists. */
export function CrownSpotlight({ compact = false, banner = false }: { readonly compact?: boolean; readonly banner?: boolean }) {
  const { navigate, user } = useApp();
  const [editions, setEditions] = useState<readonly NetworkCrown[]>([]);
  const [now, setNow] = useState(Date.now);
  const headingId = useId();

  useEffect(() => {
    // Registration badges belong to the account that fetched them; start empty for a new one.
    setEditions([]);
    const viewer = user?.id ?? null;
    let live = true;
    let latest = 0;
    const load = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      // An older refresh can finish after a newer one; only the latest may update the card.
      const request = ++latest;
      api.sundayCrownUpcoming()
        .then(({ editions: next, viewerId }) => {
          // Another tab may have signed in as someone else; keep only answers for the account shown here.
          if (live && request === latest && viewerId === viewer) setEditions(Array.isArray(next) ? next : []);
        })
        .catch(() => { /* Keep the last confirmed edition during a network interruption. */ });
    };
    load();
    const refresh = window.setInterval(load, REFRESH_MS);
    const clock = window.setInterval(() => setNow(Date.now()), CLOCK_MS);
    window.addEventListener(ENTRIES_CHANGED_EVENT, load);
    document.addEventListener('visibilitychange', load);
    return () => {
      live = false;
      window.clearInterval(refresh);
      window.clearInterval(clock);
      window.removeEventListener(ENTRIES_CHANGED_EVENT, load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [user?.id]);

  const edition = pickNetworkCrown(editions, now);
  if (!edition) return null;
  const running = edition.status === 'running';
  const full = edition.entrants >= edition.maxPlayers;
  const Heading = compact ? 'h3' : 'h2';

  return (
    <section className={'crown-spot' + (compact ? ' is-compact' : '') + (banner ? ' is-banner' : '')} aria-labelledby={headingId}>
      <ProtectedImage className="crown-spot-art" src="/assets/ui/emblems/emblem-crown.webp" alt="" />
      <div className="crown-spot-copy">
        <span className="crown-spot-kicker"><span aria-hidden="true">♛</span> Weekly freeroll · Play Money</span>
        <Heading id={headingId}>Sunday Crown</Heading>
        <p className="crown-spot-when">{crownStartLabel(edition.startAt)} · Hosted by <bdi>{edition.club.name}</bdi></p>
        <div className="crown-spot-meta">
          <b role="timer" aria-live="off">{running ? 'In play now' : `Starts in ${crownCountdownLabel(Date.parse(edition.startAt) - now)}`}</b>
          {edition.registered && <em className="crown-spot-registered">✓ You’re registered</em>}
          <span>{crownSeatsLabel(edition.entrants, edition.maxPlayers)}</span>
        </div>
        <div className="crown-spot-actions">
          <button type="button" className="crown-spot-primary" onClick={() => navigate(crownTournamentPath(edition))}>
            <GoldSurfaceLabel>{running ? 'Open my tournament' : edition.registered ? 'View my entry' : full ? 'View tournament' : 'View & register free'}</GoldSurfaceLabel>
          </button>
          {!compact && edition.club.slug && (
            <button type="button" className="crown-spot-secondary" onClick={() => navigate(`/c/${edition.club.slug}`)}><BrowserSurface />Visit the Club</button>
          )}
        </div>
        <small className="crown-spot-terms">Free entry, 10,000 chips, No-Limit Hold’em. The winner earns the Sunday Crown title and a shareable certificate. No real-money prizes.</small>
      </div>
    </section>
  );
}
