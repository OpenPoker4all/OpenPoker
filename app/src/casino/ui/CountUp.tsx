import React, { useEffect, useRef, useState } from 'react';
import { isMotionOff } from '../../lib/motion';
import { playMoney } from '../../lib/tournamentMoney';
import { countUpAt } from '../logic/win';

/** A Play Money amount that rolls to its new value. Screen readers get only the final amount. */
export function CountUp({ value, from, ms = 600, className }: { value: number; from?: number; ms?: number; className?: string }) {
  const [shown, setShown] = useState(from ?? value);
  const current = useRef(from ?? value);
  useEffect(() => {
    const start = current.current;
    if (start === value) return undefined;
    const set = (v: number) => { current.current = v; setShown(v); };
    if (isMotionOff() || ms <= 0) { set(value); return undefined; }
    const began = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const p = (now - began) / ms;
      set(countUpAt(start, value, p));
      if (p < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return <span className={className}><span aria-hidden="true">{playMoney(shown)}</span><span className="cg-sr">{playMoney(value)}</span></span>;
}
