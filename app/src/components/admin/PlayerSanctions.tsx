// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react';
import { adminControlApi, type SanctionAction } from '../../lib/admin-control-api';
import { useLoaded } from '../../lib/useLoaded';
import { LoadState } from './LoadState';
import { useApp } from '../../lib/store';
import { SanctionCard } from './SanctionCard';
import { SanctionDialog } from './SanctionDialog';
import '../../admin-control.css';

type Props = { player: { id: number; nick: string; banned?: boolean }; isSelf: boolean; onChanged: () => void };

/** Every warning and ban of one player, and the buttons to give one. */
export function PlayerSanctions({ player, isSelf, onChanged }: Props) {
  const { data, error, reload } = useLoaded(useCallback(() => adminControlApi.sanctions(player.id), [player.id]));
  const { user } = useApp();
  const isAdmin = Boolean(user?.is_admin);
  const [action, setAction] = useState<SanctionAction | null>(null);
  const changed = () => { void reload(); onChanged(); };
  return (
    <section aria-label="Warnings and bans">
      <div className="own-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAction('warn')}>Warn</button>
        {!isSelf && (isAdmin || !player.banned) && <button type="button" className="btn btn-red btn-sm" onClick={() => setAction('ban')}>{player.banned ? 'Change the ban' : 'Ban'}</button>}
        {player.banned && isAdmin && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAction('unban')}>End the ban</button>}
      </div>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data?.sanctions.length === 0 && <p className="muted">No warnings or bans.</p>}
      {data && data.sanctions.length > 0 && <ul className="control-facts">{data.sanctions.map((sanction) => <SanctionCard key={sanction.id} sanction={sanction} onChanged={changed} />)}</ul>}
      {action && <SanctionDialog player={player} action={action} onDone={changed} onClose={() => setAction(null)} />}
    </section>
  );
}
