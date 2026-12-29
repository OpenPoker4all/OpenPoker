import { useEffect, useState } from 'react';
import { formatRemaining } from '../../lib/lateRegRings';
import './rotation.css';

type Flight = { flight: number; closesAt: number };
export function FlightClock({ flights, goAt }: { flights: Flight[]; goAt?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const next = flights.find(f => f.closesAt > now);
  if (!next && !(goAt && goAt > now)) return null;
  return <div className="rotation-clock" role="timer">
    {next && <span>Flight {String.fromCharCode(64 + next.flight)} closes in <b>{formatRemaining(next.closesAt - now)}</b></span>}
    {goAt && goAt > now && <span>Go Stage in <b>{formatRemaining(goAt - now)}</b></span>}
  </div>;
}
