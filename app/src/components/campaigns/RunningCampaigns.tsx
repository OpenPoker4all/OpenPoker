// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react';
import { campaignsApi, type Campaign } from '../../lib/campaigns-api';
import { useApp } from '../../lib/store';
import { CampaignCard } from './CampaignCard';
import { CampaignDetail } from './CampaignDetail';
import '../../pages/promo-detail.css';
import './campaigns.css';

const REFRESH_MS = 60_000;
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');

/** The promotions running now, with real opt-in and progress. `wanted` opens one of them. */
export function RunningCampaigns({ wanted }: { wanted: string | null }) {
  const { user, toast, navigate, refreshUser } = useApp();
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [hasFailed, setFailed] = useState(false);
  const [openId, setOpenId] = useState(wanted);
  const [isBusy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setCampaigns((await campaignsApi.running()).campaigns); setFailed(false); }
    catch { setFailed(true); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, REFRESH_MS);
    const onPrize = () => { void load(); };
    window.addEventListener('gg:notify', onPrize);
    return () => { window.clearInterval(timer); window.removeEventListener('gg:notify', onPrize); };
  }, [load, user?.id]);
  useEffect(() => { setOpenId(wanted); }, [wanted]);

  const join = async (campaign: Campaign) => {
    setBusy(true);
    try {
      const { prize } = await campaignsApi.join(campaign.id);
      if (!prize) toast({ kind: 'success', title: 'Opted in', body: campaign.title }); // A reward announces itself.
      else { setOpenId(null); await refreshUser(); }
    } catch (e: unknown) { toast({ kind: 'error', title: 'Not joined', body: errorText(e) }); }
    await load();
    setBusy(false);
  };
  const close = () => { setOpenId(null); if (wanted) navigate('/promotions'); };
  const open = campaigns?.find((campaign) => campaign.id === openId);

  return (
    <section className="campaigns" aria-labelledby="campaigns-title">
      <h2 id="campaigns-title">Running now</h2>
      {hasFailed && !campaigns && <p className="campaigns-empty" role="alert"><span>The promotions could not be loaded.</span> <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>Retry</button></p>}
      {campaigns?.length === 0 && <p className="campaigns-empty">No limited-time promotion is running right now.</p>}
      {campaigns && campaigns.length > 0 && (
        <div className={`promo-grid campaigns-${Math.min(campaigns.length, 3)}`}>
          {campaigns.map((campaign) => <CampaignCard key={campaign.id} campaign={campaign} onOpen={() => setOpenId(campaign.id)} />)}
        </div>
      )}
      {open && <CampaignDetail campaign={open} isSignedIn={Boolean(user && !user.is_guest)} isBusy={isBusy} onClose={close} onJoin={() => void join(open)} onSignIn={() => navigate('/login')} onLink={navigate} />}
    </section>
  );
}
