// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { appLocale } from '../../lib/appLocale';

const HEIGHT = 96;
const dayName = (day: string) => new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** One number per day as bars from zero. The line above names the day under the pointer or the arrow keys, or the busiest one. */
export function DayBars({ label, values }: { label: string; values: { day: string; value: number }[] }) {
  const [picked, setPicked] = useState<number | null>(null);
  const top = Math.max(1, ...values.map(({ value }) => value));
  const busiest = values.findIndex(({ value }) => value === top);
  const shown = values[picked ?? busiest];
  const at = picked ?? Math.max(0, busiest), last = values.length - 1;
  const KEYS: Record<string, number> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: last };
  const describe = shown ? `${dayName(shown.day)}: ${shown.value.toLocaleString(appLocale())}` : '0';
  return (
    <div className="day-bars">
      <p className="small">{picked === null && <span className="muted">Busiest day</span>} <b>{describe}</b></p>
      <div className="day-bars-plot" style={{ height: HEIGHT }} role="slider" tabIndex={0} aria-label={label} aria-valuemin={1} aria-valuemax={values.length} aria-valuenow={at + 1} aria-valuetext={describe}
        onKeyDown={(e) => { if (!(e.key in KEYS)) return; e.preventDefault(); setPicked(Math.min(last, Math.max(0, KEYS[e.key]))); }} onBlur={() => setPicked(null)} onPointerLeave={() => setPicked(null)}>
        {values.map(({ day, value }, index) => (
          <span key={day} className={index === picked ? 'is-picked' : ''} onPointerEnter={() => setPicked(index)} onPointerDown={() => setPicked(index)}><i style={{ height: value ? `max(2px, ${(value / top) * 100}%)` : 0 }} /></span>
        ))}
      </div>
      <p className="day-bars-ends muted small" aria-hidden="true"><span>{values[0] && dayName(values[0].day)}</span><span>{values.length > 0 && dayName(values[values.length - 1].day)}</span></p>
    </div>
  );
}
