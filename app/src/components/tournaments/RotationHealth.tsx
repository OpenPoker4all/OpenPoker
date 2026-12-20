import { appLocale } from '../../lib/appLocale';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import './rotation.css';

type Snapshot = { checkedAt: number; checked: number; running: number; alerts: { id: string; name: string; reason: string }[] };
export function RotationHealth() {
  const [health, setHealth] = useState<Snapshot | null>();
  useEffect(() => {
    let active = true;
    let timer: number;
    async function poll() {
      const result = await api.admin.rotationHealth().catch(() => null);
      if (!active) return;
      setHealth(result);
      timer = window.setTimeout(poll, 30000);
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, []);
  return <section className="rotation-health" aria-label="Tournament health">
    <strong>Play Money tournament health</strong>
    {!health ? <p>{health === null ? 'Monitoring unavailable · retrying' : 'Checking rotation…'}</p> :
      <><p>{health.checked} scheduled events · {health.running} live · Checked {new Date(health.checkedAt).toLocaleTimeString(appLocale())}</p>
        <div role="status">{health.alerts.length ? health.alerts.map(a =>
          <p key={a.id}><b>{a.reason}</b> · {a.name} <small>{a.id}</small></p>) :
          health.checked ? 'No alerts · Past and next 24 hours' : 'No scheduled events found'}</div></>}
  </section>;
}
