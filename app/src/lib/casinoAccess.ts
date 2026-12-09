// What the top of the Casino tab offers each kind of visitor.

export type CasinoActionKey = 'guest' | 'login' | 'register';

export type CasinoAction = { readonly key: CasinoActionKey; readonly label: string; readonly primary: boolean };

export type CasinoAccess = {
  readonly kind: 'visitor' | 'guest' | 'player';
  readonly showBanner: boolean;
  readonly showGamingo: boolean;
  readonly badge: string | null;
  readonly title: string;
  readonly copy: string;
  /** The one-line version of `copy` for the desktop banner. */
  readonly line: string;
  readonly actions: readonly CasinoAction[];
};

const VISITOR: CasinoAccess = Object.freeze({
  kind: 'visitor',
  showBanner: true,
  showGamingo: false,
  badge: null,
  title: 'Play the casino free',
  copy: 'Every game runs on free Play Money. Start as a guest in one tap, or log in to keep your chips.',
  line: 'Every game runs on free Play Money.',
  actions: Object.freeze<CasinoAction[]>([
    { key: 'guest', label: 'Play free as guest', primary: true },
    { key: 'login', label: 'Log in', primary: false },
  ]),
});

const PLAYER: CasinoAccess = Object.freeze({
  kind: 'player', showBanner: false, showGamingo: true, badge: null, title: '', copy: '', line: '', actions: Object.freeze([]),
});

/** The account wording shared with the Profile page (accountIdentity() in accountHub.ts). */
export type GuestIdentity = { readonly guest: boolean; readonly badge: string; readonly upgradeCopy: string | null };

/** The Casino banner for no account, a throwaway guest account, or a real player. */
export function casinoAccess(user: { readonly id: number } | null | undefined, identity: GuestIdentity): CasinoAccess {
  if (!user) return VISITOR;
  if (!identity.guest) return PLAYER;
  return Object.freeze({
    kind: 'guest',
    showBanner: true,
    showGamingo: true,
    badge: identity.badge,
    title: 'You are playing as a guest',
    copy: identity.upgradeCopy || '',
    line: 'Progress stays on this device until you create a free account.',
    actions: Object.freeze<CasinoAction[]>([{ key: 'register', label: 'Create free account', primary: true }]),
  });
}
