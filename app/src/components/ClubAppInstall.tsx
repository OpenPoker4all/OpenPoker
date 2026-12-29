import React, { useEffect, useReducer, useRef, useState } from 'react';
import {
  detectPlatform,
  installPromptAvailable,
  isStandalone,
  promptInstall,
  subscribeInstall,
  type Platform,
} from '../lib/install';
import { clubAppLink, displayLink, shareLink } from '../lib/clubLink';

/* "Download the club app" on a club's page. On the club's own link Android installs it with one
   tap (the browser's install dialog); iPhone has no install API, so it shows the two Share-sheet
   steps. Anywhere else the button first opens the club's own link, where the install is ready. */

type Help = 'ios' | 'android' | 'desktop';

function PhoneGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <rect x="7" y="2.5" width="10" height="19" rx="2.4" stroke="currentColor" strokeWidth="1.7" fill="none" />
      <path d="M12 7.5v6.2M9.4 11.4 12 14l2.6-2.6" stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="18.3" r="1" fill="currentColor" />
    </svg>
  );
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="club-share-glyph">
      <path d="M12 3v11M8.5 6.5 12 3l3.5 3.5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 11v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-7" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function caption(platform: Platform, onClubHost: boolean, promptReady: boolean): string {
  if (!onClubHost) return 'Opens the club’s own link to install';
  // Whole sentences without the club name, so the app translates them.
  if (platform === 'ios') return 'Adds the club to your Home Screen';
  if (platform === 'android') return promptReady ? 'One tap · no app store needed' : 'Adds the club to your home screen';
  return promptReady ? 'Installs on this computer' : 'Best on your phone';
}

type InstallProps = {
  readonly clubName: string;
  readonly shareUrl: string;
  readonly onClubHost: boolean;
  /** Opened from the organizer's app link: bring the install into view. */
  readonly spotlight: boolean;
};

export function ClubAppInstall({ clubName, shareUrl, onClubHost, spotlight }: InstallProps) {
  const [platform] = useState(detectPlatform);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [help, setHelp] = useState<Help | null>(null);
  const [busy, setBusy] = useState(false);
  const [installed, setInstalled] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => subscribeInstall(refresh), []);
  useEffect(() => {
    if (!spotlight) return;
    box.current?.scrollIntoView({ block: 'center' });
    // iPhone has no install dialog to open, so its steps are what the member came for.
    if (platform === 'ios' && onClubHost) setHelp('ios');
  }, [spotlight, platform, onClubHost]);

  if (isStandalone()) return null;
  const promptReady = installPromptAvailable();

  const install = async () => {
    if (!onClubHost) {
      window.location.assign(clubAppLink(shareUrl));
      return;
    }
    if (platform === 'ios') {
      setHelp('ios');
      return;
    }
    if (promptReady) {
      setBusy(true);
      const outcome = await promptInstall();
      setBusy(false);
      if (outcome === 'accepted') setInstalled(true);
      // Dismissed: the member chose not to install now; no steps are pushed on them.
      if (outcome !== 'unavailable') return;
    }
    setHelp(platform === 'android' ? 'android' : 'desktop');
  };

  return (
    <div ref={box} className={spotlight ? 'club-app club-app-spotlight' : 'club-app'}>
      {installed ? (
        <p className="club-app-done" role="status"><b>App installed.</b> Open {clubName} from your home screen.</p>
      ) : (
        <>
          <button type="button" className="th-btn club-app-btn" onClick={() => void install()} disabled={busy} aria-expanded={help ? true : undefined}>
            <PhoneGlyph /> {busy ? 'Opening the installer…' : 'Download the club app'}
          </button>
          <p className="club-app-note">{caption(platform, onClubHost, promptReady)}</p>
        </>
      )}
      {help === 'ios' && !installed && (
        <ol className="club-app-steps" aria-label="Add the club to your iPhone Home Screen">
          <li>Tap <ShareGlyph /> <b>Share</b> in Safari’s toolbar.</li>
          <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
        </ol>
      )}
      {help === 'android' && !installed && (
        <ol className="club-app-steps" aria-label="Install the club app from the browser menu">
          <li>Open the browser menu: <b>⋮</b> in Chrome, <b>≡</b> in Samsung Internet.</li>
          <li>Tap <b>Install app</b> or <b>Add page to → Home screen</b>.</li>
        </ol>
      )}
      {help === 'desktop' && !installed && (
        <p className="club-app-steps">Open <b>{displayLink(shareUrl)}</b> on your phone and tap <b>Download the club app</b>.</p>
      )}
    </div>
  );
}

type ShareProps = { readonly clubName: string; readonly shareUrl: string };

/** A small Share button for visitors and members: the phone's share sheet, or a copied link. */
export function ClubShareButton({ clubName, shareUrl }: ShareProps) {
  const [notice, setNotice] = useState('');
  const share = async () => {
    const outcome = await shareLink({ title: clubName, text: `Join ${clubName}, a poker club on OpenPlayers.`, url: shareUrl });
    setNotice(outcome === 'copied' ? 'Link copied' : outcome === 'failed' ? displayLink(shareUrl) : '');
  };
  return (
    <span className="club-share-wrap">
      <button type="button" className="club-share" onClick={() => void share()} aria-label="Share this club">
        <ShareGlyph />
      </button>
      {notice && <span className="club-share-notice" role="status">{notice}</span>}
    </span>
  );
}

/** The owner's card: their casino link and the app link that installs it for members. */
export function ClubAppInvite({ clubName, shareUrl }: ShareProps) {
  const [notice, setNotice] = useState('');
  // Shown after the message when the link could not be shared or copied, so the owner can copy it by hand.
  const [manualLink, setManualLink] = useState('');
  const appLink = clubAppLink(shareUrl);
  // Each message is a whole sentence, so the page translator finds it; the link is shown beside it.
  const send = async (url: string, link: 'app' | 'casino', text: string) => {
    const outcome = await shareLink({ title: clubName, text, url });
    const app = link === 'app';
    setNotice(
      outcome === 'copied' ? (app ? 'App link copied. Paste it in your members’ group.' : 'Casino link copied. Paste it in your members’ group.')
        : outcome === 'failed' ? (app ? 'Copy this app link:' : 'Copy this casino link:')
          : outcome === 'shared' ? (app ? 'App link shared.' : 'Casino link shared.') : '',
    );
    setManualLink(outcome === 'failed' ? url : '');
  };
  return (
    <section className="club-invite" aria-labelledby="club-invite-title">
      <div>
        <p className="th-eyebrow">YOUR CASINO LINK</p>
        <h2 id="club-invite-title">Bring your members to the app</h2>
        <p>Post the app link in your group. Members open it and install {clubName} in one tap on Android, or two on iPhone.</p>
      </div>
      <div className="club-invite-links">
        <span className="th-url-pill">{displayLink(shareUrl)}</span>
        <button type="button" className="th-btn" onClick={() => void send(appLink, 'app', `Install the ${clubName} app:`)}>
          Share the app link
        </button>
        <button type="button" className="th-btn" onClick={() => void send(shareUrl, 'casino', `Join ${clubName} on OpenPlayers:`)}>
          Share the casino link
        </button>
      </div>
      {notice && <p className="club-invite-notice" role="status">{notice}{manualLink && <> <span className="club-invite-manual-link">{manualLink}</span></>}</p>}
    </section>
  );
}
