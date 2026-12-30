import { showsOneTimeCode } from './lib/versionCheck';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AppProvider } from './lib/store';
import { WaitlistProvider } from './lib/waitlistState';
import { I18nProvider } from './lib/i18n';
import { VersionGate } from './components/VersionGate';
import { markSamsungPaint } from './lib/browserColors';
import './fonts.css';
import './styles.css';
import './design-v2.css';
import './vivid.css';
import './responsive.css';
import './lobby-filters.css';
import './tournament-filters.css';
import './table-chat.css';
import './phone-shell.css';
import './phone-event-rows.css';
import './phone-events-top.css';
import './phone-home-lists.css';
import './phone-home-foryou.css';
import './phone-home-top.css';
import './phone-chrome.css';
import './phone-account.css';
import './slots.css';
import './tournaments-ref.css';
import './home-feed.css';
import './mypage.css';
import './propbet.css';
import './game-info.css';
import './tournament-lobby.css';
import './lobby-panels.css';
import './lobby-header.css';
import './ocean.css';
import './game-tabs.css';
import './cashier.css';
import './premium.css';
import './table-premium.css';
import './pokercraft.css';
import './spin.css';
import './battle.css';
import './motion.css';
import './table-stage.css';
import './table-options.css';
import './table-art.css';
import './table-phone.css';
import './table-phone-look.css';
import './table-buttons.css';
import './table-allin.css';
import './table-show-card.css';
import './table-hero-peel.css';
import './table-confirm.css';
import './table-topbar-history.css';
import './table-tips.css';
import './table-reactions.css';
import './table-phone-pots.css';
import './table-phone-clock.css';
import './table-phone-win.css';
import './table-phone-seat.css';
import './table-phone-layout.css';
import './table-multiboard.css';
import './phone-landscape.css';
import './table-desktop.css';
import './table-emerald-assets.css';
import './account-premium.css';
import './card-polish.css';
import './card-art.css';
import './desktop-event-rows.css';
import './desktop-side-panel.css';
import './desktop-series-bar.css';
import './desktop-home-heads.css';
import './desktop-game-tabs.css';
import './desktop-game-wordmarks.css';
import './desktop-rail.css';
import './desktop-header-fit.css';
import './desktop-left-menu.css';
import './desktop-header-glass.css';
import './desktop-table-list.css';
import './desktop-table-preview.css';
import './desktop-lobby-banner.css';
import './desktop-group-view.css';
import './desktop-group-seatme.css';
import './desktop-tables-toolbar.css';
import './desktop-filters-popup.css';
import './desktop-tournament-head.css';
import './desktop-casino-heads.css';
import './desktop-casino-tabs.css';
import './desktop-casino-wins.css';
import './desktop-casino-access.css';
import './desktop-slots-page.css';
import './desktop-slot-tiles.css';
import './desktop-slot-game.css';
import './slots-art.css';
import './desktop-organizers.css';
import './desktop-club-profile.css';
import './desktop-cashier.css';
import './desktop-rewards.css';
import './desktop-mypage.css';
import './desktop-role-guide.css';
import './desktop-wallet.css';
import './desktop-transactions.css';
import './desktop-settings.css';
import './desktop-messages.css';
import './desktop-profile.css';
import './desktop-balances.css';
import './desktop-cashier-btn.css';
import './desktop-rail-shortcuts.css';
import './desktop-tournament-ledger.css';
import './desktop-tournament-side.css';
import './desktop-tournament-series.css';
import './desktop-tournament-listhead.css';
import './desktop-promotions.css';
import './desktop-op-pass.css';
import './desktop-topnav.css';
import './desktop-jackpot.css';
import './table-crowd.css';
import './bot-moves.css';
import './desktop-home-hero.css';
import './desktop-home-hero-carousel.css';
import './desktop-home-season.css';
import './desktop-home-foryou.css';
import './desktop-home-foryou-live.css';
import './desktop-home-tv.css';
import './desktop-home-tv-live.css';
import './desktop-home-tourn.css';
import './desktop-home-features.css';
import './desktop-home-casino.css';
import './desktop-home-footer.css';
import './desktop-cash-ledger.css';
import './desktop-casino-fixes.css';
import './player-gold.css';
import './player-services.css';
import './game-lobbies.css';
import './game-dialogs.css';
import './casino-rooms.css';
// The desktop table: the last page skin, under the brand colours and the phone layer.
import './table-desktop-pro.css';
// Solid text under Samsung's night filter. Its rules only apply there and are !important,
// so they hold over the brand colours that follow.
import './screen-polish.css';
import './samsung-gradient-text.css';
import './phone-stakes.css';
// Brand colours stay last so they win over every older page skin.
import './brand-colors.css';
import './phone-clarity.css';
import { installAutoSurfaces } from './components/autoSurfaces';

// Remove credentials retained by older clients, even for already signed-in users.
try { localStorage.removeItem('ggpoker.rememberPassword'); } catch { /* storage unavailable */ }
try { sessionStorage.removeItem('ggpoker.pendingLogin'); } catch { /* storage unavailable */ }

markSamsungPaint();
createRoot(document.getElementById('root')!).render(
  <VersionGate>
    <I18nProvider>
      <AppProvider>
        <WaitlistProvider>
          <App />
        </WaitlistProvider>
      </AppProvider>
    </I18nProvider>
  </VersionGate>
);
installAutoSurfaces();

// Production only: the service worker makes the phone client installable and
// keeps the shell available on a weak connection. It stays out of the Vite dev
// server so HMR is never served from a cache.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Only reload when an existing worker is replaced, not on the first install.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // With a one-time code on screen the version check brings the update later.
    if (!hadController || refreshing || showsOneTimeCode()) return;
    refreshing = true;
    // A new worker means a new app build; reload once so the phone leaves the
    // old cached bundle behind.
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => registration.update().catch(() => undefined))
      .catch(() => { /* installable features stay optional */ });
  });
}
