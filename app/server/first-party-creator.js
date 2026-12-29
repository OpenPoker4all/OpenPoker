// SPDX-License-Identifier: AGPL-3.0-only
// The verified directory entry for the creator of the built-in games. It comes from the code, not from an
// account: nicknames are not unique, so nobody can take the credit by registering the same name.
import { CASINO_MARKETPLACE_PLUGINS } from './casino-marketplace-plugins.js';
import { FOUNDING_CREATORS } from './ecosystem-plugins.js';

const founder = FOUNDING_CREATORS.find((c) => c.id === 'creator-dansidanutz');

/** The directory entry, listing only the games that are still published in the Marketplace. */
function firstPartyCreator({ isPublished, studioRoot }) {
  const plugins = CASINO_MARKETPLACE_PLUGINS.filter((p) => isPublished(p.id)).map((p) => ({
    id: p.id, slug: p.id, name: p.name, category: 'extensions', summary: p.summary, status: 'available', play_path: p.play_path,
  }));
  return {
    id: founder.id, ownerId: 0, name: founder.display_name, slug: 'dansidanutz', bio: founder.summary, status: 'approved', verified: true,
    nick: founder.handle, avatar: '/assets/brand/creator.webp', country: '', studioUrl: `${studioRoot}/@dansidanutz`,
    pluginCount: plugins.length, plugins,
  };
}

const FOUNDER_CONTRIBUTION_ID = 'contrib-rake-lab';

/** An account is the founder's only when it also owns the reviewed Rake Lab plugin: a nickname alone proves nothing. */
const isFounderAccount = (creator) => creator.nick === founder.handle && creator.plugins.some((p) => p.id === FOUNDER_CONTRIBUTION_ID);

/** Puts the founding creator first and folds the founder's own account into that card. Later pages stay as they are. */
export function withFirstPartyCreator({ creators, offset, isPublished, studioRoot }) {
  if (offset) return creators;
  const builtIn = firstPartyCreator({ isPublished, studioRoot });
  const builtInIds = new Set(builtIn.plugins.map((p) => p.id));
  const contributed = creators.filter(isFounderAccount).flatMap((c) => c.plugins).filter((p) => !builtInIds.has(p.id));
  const plugins = [...builtIn.plugins, ...contributed];
  return [{ ...builtIn, builtInCount: builtIn.plugins.length, plugins, pluginCount: plugins.length }, ...creators.filter((c) => !isFounderAccount(c))];
}
