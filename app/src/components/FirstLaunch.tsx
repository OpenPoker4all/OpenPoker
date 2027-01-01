import React from 'react';
import { useApp } from '../lib/store';

export function FirstLaunch() {
  const { user, brand, dismissFirstLaunch, navigate } = useApp();

  const seeRewards = () => {
    dismissFirstLaunch();
    navigate('/rewards');
  };

  return (
    <details className="welcome-tips-inline">
      <summary>How to play</summary>
      <div className="welcome-card">
        <button className="welcome-close" aria-label="Close" onClick={dismissFirstLaunch}>✕</button>
        <picture>
          <source media="(prefers-reduced-motion: reduce)" srcSet={brand.logo} />
          <img className="welcome-logo welcome-logo--sweep" src="/assets/brand/openplayers-lockup-sweep.gif" width={1536} height={384} alt="OpenPlayers" />
        </picture>
        <p className="install-kicker">YOU&apos;RE IN</p>
        <h1 className="welcome-title">{user ? `Welcome, ${user.nick}` : 'Welcome to OpenPlayers'}</h1>
        <p className="welcome-sub">The app is ready. Three things worth knowing:</p>
        <ul className="welcome-tips">
          <li>
            <b>1</b>
            <span><b>Pick a table</b> in the lobby. Watch first or choose a seat to play.</span>
          </li>
          <li>
            <b>2</b>
            <span><b>Stay in the game</b> — the app keeps you signed in and remembers your table settings.</span>
          </li>
          <li>
            <b>3</b>
            <span><b>Collect as you play</b> — daily missions, tickets and the leaderboard live under Rewards.</span>
          </li>
        </ul>
        <button className="btn btn-red btn-block install-primary" onClick={dismissFirstLaunch}>Got it</button>
        <button className="install-skip" onClick={seeRewards}>Rewards</button>
      </div>
    </details>
  );
}
