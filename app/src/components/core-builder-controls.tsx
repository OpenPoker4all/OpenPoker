import { useId, type ReactNode } from 'react';

/** A rounded settings card with a title row and an optional control on the right. */
export function Card({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <section className="ctb-card">
      <div className="ctb-card-head"><span>{title}</span>{aside}</div>
      {children}
    </section>
  );
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: ReadonlyArray<{ key: T; label: string }>; onChange: (v: T) => void;
}) {
  return (
    <div className="ctb-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.key)} type="button" role="radio" aria-checked={value === o.key}
          className={value === o.key ? 'is-on' : ''} onClick={() => onChange(o.key)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Toggle({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={`ctb-switch${on ? ' is-on' : ''}`} onClick={() => onChange(!on)}><i /></button>
  );
}

/** Steps through a fixed list of values with − and + buttons. */
export function Stepper<T extends number>({ label, value, values, format, onChange }: {
  label: string; value: T; values: readonly T[]; format: (v: T) => string; onChange: (v: T) => void;
}) {
  const at = values.indexOf(value);
  return (
    <div className="ctb-stepper" aria-label={label}>
      <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={at <= 0} onClick={() => onChange(values[at - 1])}>−</button>
      <output>{format(value)}</output>
      <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={at >= values.length - 1} onClick={() => onChange(values[at + 1])}>+</button>
    </div>
  );
}

export function Slider({ label, caption, value, min, max, step, format, onChange }: {
  label: string; caption?: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void;
}) {
  const id = useId();
  const pct = ((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100;
  return (
    <div className={`ctb-slider${caption ? ' has-caption' : ''}`}>
      <div className="ctb-slider-head">
        <label htmlFor={id} className={caption ? undefined : 'sr-only'}>{caption ?? label}</label>
        <output htmlFor={id}>{format(value)}</output>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(e) => onChange(Number(e.target.value))} />
      <div className="ctb-slider-ends"><span>{format(min)}</span><span>{format(max)}</span></div>
    </div>
  );
}

export function NumberBox({ label, value, min = 0, onChange }: { label: string; value: number; min?: number; onChange: (v: number) => void }) {
  return (
    <label className="ctb-box">
      <span>{label}</span>
      <input type="number" inputMode="numeric" min={min} value={value} onChange={(e) => onChange(Math.max(min, Math.round(Number(e.target.value) || 0)))} />
    </label>
  );
}
