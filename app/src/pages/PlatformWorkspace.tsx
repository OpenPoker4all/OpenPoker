import { WorkspaceMark } from '../components/WorkspaceMark';
import { WelcomeGift } from '../components/WelcomeGift';
import { useApp } from '../lib/store';
import { PageShell } from '../components/PageShell';
import { ContributorWorkspace } from '../components/ContributorWorkspace';
import { CreatorStudioOverview } from '../components/CreatorStudioOverview';
import { MarketplacePublisher } from '../components/MarketplacePublisher';
import { OrganizerBilling } from '../components/OrganizerBilling';
import { OrganizerOffer } from '../components/OrganizerOffer';
import { OrganizerWorkspace } from '../components/OrganizerWorkspace';
import { PlayMoneyPlugins } from '../components/PlayMoneyPlugins';
import { ProfileWorkspaceTabs } from '../components/ProfileWorkspaceTabs';
import '../profile-roles.css';

export function PlatformWorkspace({ kind }: { kind: 'contributor' | 'organiser' }) {
  const { user, navigate } = useApp();
  return <PageShell activeTop={kind}>
    <div className="page platform-workspace" data-workspace={kind}>
    {(!user || user.is_guest) && kind === 'organiser' ? <OrganizerOffer /> : !user || user.is_guest ? <section className="contributor-workspace"><ProfileWorkspaceTabs active={kind} /><p className="account-eyebrow">YOUR WORKSPACE</p><h1>Creator</h1><p>Sign in to open this workspace. Play Money games remain free.</p><button onClick={() => navigate('/login?returnTo=' + kind)}>Sign in</button></section> : <>
      <header className="workspace-intro">
        <a href="#/my-page?tab=overview">← Profile and role guide</a>
        <ProfileWorkspaceTabs active={kind} />
        {kind === 'contributor' && <><h1 className="op-title"><WorkspaceMark name="studio" /> Creator Studio</h1></>}
      </header>
      <WelcomeGift key={user.id + kind} role={kind === 'organiser' ? 'organizer' : 'contributor'} />
      {kind === 'contributor' ? <>
        <div className="mp-container"><CreatorStudioOverview key={'studio-' + user.id} userId={user.id} /><OrganizerBilling key={user.id} userId={user.id} role="contributor" /><MarketplacePublisher userId={user.id} onLogin={() => navigate('/login?returnTo=' + kind)} /></div>
        <ContributorWorkspace key={user.id} /><PlayMoneyPlugins />
      </> : <OrganizerWorkspace key={user.id} userId={user.id} />}
    </>}
    </div>
  </PageShell>;
}
