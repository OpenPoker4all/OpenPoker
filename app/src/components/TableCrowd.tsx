import React from 'react';
import { crowdLabel } from '../lib/fieldCount';
import { useApp } from '../lib/store';

type Props = { tables: readonly { readonly players: number; readonly bots?: number }[] };

/** Everyone seated now, with the bots named, and the way to the page that explains them. */
export function TableCrowd({ tables }: Props) {
  const { navigate } = useApp();
  const label = crowdLabel(tables);
  if (!label) return null;
  return (
    <span className="table-crowd">
      <span>{label}</span>
      <button type="button" onClick={() => navigate('/support')}>Why bots?</button>
    </span>
  );
}
