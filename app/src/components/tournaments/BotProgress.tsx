import React, { useEffect, useState } from 'react';
import { appLocale } from '../../lib/appLocale';
import { api } from '../../lib/api';
import type { Training } from '../../lib/academy';

const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1);
export function BotProgress() {
  const [open, toggle] = useState(false);
  const [id, select] = useState(0);
  const [displayed, show] = useState(0);
  const [data, set] = useState<Training | null>();
  const [filter, search] = useState('');
  const [failed, fail] = useState(false);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!open) return;
    let active = true;
    async function refresh() {
      try {
        const result = await api.beatBots({ op: 'progress', bot: id });
        if (active) {
          show(id);
          set(result.progress);
          fail(false);
        }
      } catch {
        if (active) fail(true);
      }
      if (active) tick(Date.now());
    }
    void refresh();
    const timer = setInterval(refresh, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [open, id]);
  const bot = data?.bots[displayed],
    points = data?.history;
  const sorted = data?.bots
    .filter((b) => b.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => b.latest.delta - a.latest.delta);
  return (
    <div className="bb-training">
      <button type="button" aria-expanded={open} onClick={() => toggle(!open)}>
        {open ? 'Hide bot progress' : 'View bot progress'}
      </button>
      {open && (
        <>
          {failed && <p role="alert">Refresh failed. Retrying in one minute.</p>}
          {!data && !failed && (
            <p>{data === null ? 'Training results are unavailable.' : 'Loading training results…'}</p>
          )}
          {data && bot && points && (
            <>
              <h2>
                {data.bots.length} bots · {data.events.toLocaleString(appLocale())} self-play tournaments
              </h2>
              <p>
                {now - data.saved > 900000 ? 'Updates delayed · ' : ''}Training snapshot{' '}
                {new Date(data.saved).toLocaleString(appLocale())}
              </p>
              <section aria-live="polite">
                <strong>
                  {bot.name} · {bot.style}
                </strong>
                <h2>
                  {signed(bot.latest.delta)} places ± {bot.latest.margin.toFixed(1)}
                </h2>
                Average finish out of 100 · {bot.latest.baseline.toFixed(1)} original →{' '}
                {(bot.latest.baseline - bot.latest.delta).toFixed(1)} trained
                <svg
                  viewBox="0 0 320 100"
                  role="img"
                  aria-label="Change in average finish over training tournaments. Above zero is better."
                >
                  <path d="M0 50H320" stroke="#90a5aa" strokeDasharray="4 4" />
                  <polyline
                    fill="none"
                    stroke="#78e6ce"
                    strokeWidth="2"
                    points={points
                      .map((p) =>
                        [
                          2 + (316 * p.events) / bot.latest.events,
                          50 - (48 * p.delta) / Math.max(1, ...points.map((h) => Math.abs(h.delta))),
                        ].join(','),
                      )
                      .join(' ')}
                  />
                </svg>
                <div className="bb-axis">
                  <span>{points[0].events.toLocaleString(appLocale())} games</span>
                  <span>{bot.latest.events.toLocaleString(appLocale())} games</span>
                </div>
                <details>
                  <summary>Benchmark history</summary>
                  <div className="bb-history">
                    {points
                      .slice()
                      .reverse()
                      .map((p) => (
                        <div key={p.events}>
                          {p.events.toLocaleString(appLocale())} games · {signed(p.delta)} ±{' '}
                          {p.margin.toFixed(1)} places
                        </div>
                      ))}
                  </div>
                </details>
              </section>
              <p>
                Every 500 tournaments after the first 100, each bot faces the same frozen opponents and deals
                as its original version across {bot.latest.n} paired trials. Positive means a better finish.
                The ± range estimates 95% uncertainty. If it crosses zero, the direction is uncertain.
              </p>
              <input
                type="search"
                aria-label="Find a bot"
                placeholder="Find a bot"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              <div className="bb-axis">
                <strong>Bot</strong>
                <strong>Places gained</strong>
              </div>
              <div className="bb-history">
                {sorted?.map((b) => (
                  <button
                    type="button"
                    key={b.id}
                    aria-pressed={displayed === b.id}
                    onClick={() => {
                      if (id !== b.id) {
                        select(b.id);
                      }
                    }}
                  >
                    <span>{b.name}</span>
                    <span>
                      {signed(b.latest.delta)} ± {b.latest.margin.toFixed(1)}
                    </span>
                  </button>
                ))}
                {!sorted?.length && 'No matching bots.'}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
