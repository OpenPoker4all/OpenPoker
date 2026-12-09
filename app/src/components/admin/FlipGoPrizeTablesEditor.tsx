import React from 'react';

export type FlipGoPrizeBand = { from: number; to: number; amount: number };
export type FlipGoPrizeTable = { qualifiers: number; pool: number; bands: FlipGoPrizeBand[] };

export const validateFlipGoPrizeTables = (tables: FlipGoPrizeTable[]): string[] => {
  const errors: string[] = [];
  if (tables.length > 32) errors.push('Use at most 32 prize tables.');
  if (tables.reduce((n, table) => n + table.bands.length, 0) > 2000) errors.push('Use at most 2,000 prize bands.');
  const keys = new Set<string>();
  tables.forEach((table, tableIndex) => {
    const label = `Table ${tableIndex + 1}`;
    if (!Number.isSafeInteger(table.qualifiers) || table.qualifiers < 1 || table.qualifiers > 5000) errors.push(`${label}: qualifiers must be 1–5,000.`);
    if (!Number.isSafeInteger(table.pool) || table.pool < 1) errors.push(`${label}: pool must be a positive whole number.`);
    const key = `${table.qualifiers}:${table.pool}`;
    if (keys.has(key)) errors.push(`${label}: qualifier and pool pair must be unique.`);
    keys.add(key);
    let expectedFrom = 1;
    let total = 0;
    table.bands.forEach((band, bandIndex) => {
      const bandLabel = `${label}, band ${bandIndex + 1}`;
      if (!Number.isSafeInteger(band.from) || !Number.isSafeInteger(band.to) || band.from !== expectedFrom || band.to < band.from || band.to > table.qualifiers) errors.push(`${bandLabel}: bands must be contiguous from place 1 through qualifiers.`);
      if (!Number.isSafeInteger(band.amount) || band.amount < 1) errors.push(`${bandLabel}: amount must be a positive whole number.`);
      if (Number.isSafeInteger(band.from) && Number.isSafeInteger(band.to) && band.to >= band.from) total += (band.to - band.from + 1) * (band.amount || 0);
      expectedFrom = Number.isSafeInteger(band.to) ? band.to + 1 : expectedFrom;
    });
    if (expectedFrom !== table.qualifiers + 1) errors.push(`${label}: bands must cover every place through qualifiers.`);
    if (Number.isSafeInteger(table.pool) && total !== table.pool) errors.push(`${label}: band amounts must sum to the pool (${table.pool}).`);
  });
  return errors;
};

const positiveInt = (value: string) => Math.max(0, Number(value) || 0);
const emptyBand = (from = 1): FlipGoPrizeBand => ({ from, to: from, amount: 0 });

export function FlipGoPrizeTablesEditor({ value, onChange }: { value?: FlipGoPrizeTable[]; onChange: (tables: FlipGoPrizeTable[]) => void }) {
  const tables = value || [];
  const errors = validateFlipGoPrizeTables(tables);
  const updateTable = (index: number, patch: Partial<FlipGoPrizeTable>) => onChange(tables.map((table, i) => i === index ? { ...table, ...patch } : table));
  const updateBand = (tableIndex: number, bandIndex: number, patch: Partial<FlipGoPrizeBand>) => onChange(tables.map((table, i) => i === tableIndex ? { ...table, bands: table.bands.map((band, j) => j === bandIndex ? { ...band, ...patch } : band) } : table));
  return <section className="admin-card" style={{ gridColumn: '1 / -1' }} aria-label="Exact Flip and Go prize tables">
    <div className="between"><div><h4 style={{ margin: 0 }}>Optional exact Go prize tables</h4><p className="muted small">Each table applies only to an actual qualified Go final with its exact qualifier field and pool. Other combinations, including events that skip Flip, keep the standard schedule.</p></div><button type="button" className="btn btn-ghost btn-sm" disabled={tables.length >= 32} onClick={() => onChange([...tables, { qualifiers: 2, pool: 100, bands: [{ from: 1, to: 1, amount: 60 }, { from: 2, to: 2, amount: 40 }] }])}>+ Add table</button></div>
    {tables.map((table, tableIndex) => <div key={tableIndex} className="admin-card" style={{ marginTop: 10 }}>
      <div className="between"><strong>Exact field {tableIndex + 1}</strong><button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(tables.filter((_, i) => i !== tableIndex))}>Remove</button></div>
      <div className="admin-form" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <label className="admin-label">Qualifiers<input className="admin-input" type="number" min="1" max="5000" step="1" value={table.qualifiers} onChange={(e) => updateTable(tableIndex, { qualifiers: positiveInt(e.target.value) })} /></label>
        <label className="admin-label">Pool (whole Play Money)<input className="admin-input" type="number" min="1" step="1" value={table.pool} onChange={(e) => updateTable(tableIndex, { pool: positiveInt(e.target.value) })} /></label>
      </div>
      {table.bands.map((band, bandIndex) => <div className="admin-form" key={bandIndex} style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', marginTop: 6 }}>
        <label className="admin-label">From<input className="admin-input" type="number" min="1" step="1" value={band.from} onChange={(e) => updateBand(tableIndex, bandIndex, { from: positiveInt(e.target.value) })} /></label>
        <label className="admin-label">To<input className="admin-input" type="number" min="1" step="1" value={band.to} onChange={(e) => updateBand(tableIndex, bandIndex, { to: positiveInt(e.target.value) })} /></label>
        <label className="admin-label">Amount<input className="admin-input" type="number" min="1" step="1" value={band.amount} onChange={(e) => updateBand(tableIndex, bandIndex, { amount: positiveInt(e.target.value) })} /></label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => updateTable(tableIndex, { bands: table.bands.filter((_, i) => i !== bandIndex) })}>Remove band</button>
      </div>)}
      <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} disabled={table.bands.length >= table.qualifiers} onClick={() => updateTable(tableIndex, { bands: [...table.bands, emptyBand((table.bands.at(-1)?.to ?? 0) + 1)] })}>+ Add band</button>
    </div>)}
    {errors.length > 0 && <div role="alert" className="admin-note" style={{ marginTop: 10 }}>{errors.map((error) => <div key={error}>{error}</div>)}</div>}
  </section>;
}
