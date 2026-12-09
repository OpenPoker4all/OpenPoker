import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/store';

const MIN_SECONDS = 3;
const MAX_SECONDS = 15;

/** How long the startup card stays up before the app opens (3 to 15 seconds). */
export function StartupCardSeconds() {
  const { brand, refreshBrand, toast } = useApp();
  const [seconds, setSeconds] = useState(brand.introSeconds);
  useEffect(() => setSeconds(brand.introSeconds), [brand.introSeconds]);
  const valid = Number.isInteger(seconds) && seconds >= MIN_SECONDS && seconds <= MAX_SECONDS;
  const save = async () => {
    try {
      await api.admin.saveSettings({ startup_card_seconds: seconds });
      await refreshBrand();
      toast({ kind: 'success', title: 'Startup card time saved', body: `${seconds} seconds` });
    } catch (err: any) { toast({ kind: 'error', title: 'Save failed', body: err.message }); }
  };
  return (
    <div className="admin-card">
      <div className="panel-title">Startup card time</div>
      <p className="muted small" style={{ margin: '0 0 8px' }}>Seconds the card stays up after the logo, so people can read it. Once the app is ready, a tap skips it.</p>
      <div className="row">
        <input aria-label="Startup card seconds" type="number" min={MIN_SECONDS} max={MAX_SECONDS} step={1} value={seconds} style={{ width: 80 }} onChange={(e) => setSeconds(Number(e.target.value))} />
        <span className="muted small">seconds ({MIN_SECONDS} to {MAX_SECONDS})</span>
        <button className="btn btn-red btn-sm" disabled={!valid || seconds === brand.introSeconds} onClick={save}>Save</button>
      </div>
    </div>
  );
}
