// Which list a cash lobby opens on. The desktop opens on Group View (one row per stake, with
// Seat me), like GGPoker; a player who switches to Table View keeps it. The phone keeps its
// table list.

export type LobbyView = 'table' | 'group';

const KEY = 'op.lobbyView';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function lobbyViewFor(store: Store | null = storage(), isDesktop = true): LobbyView {
  if (!isDesktop) return 'table';
  let saved: string | null = null;
  try {
    saved = store?.getItem(KEY) ?? null;
  } catch {
    saved = null;
  }
  return saved === 'table' || saved === 'group' ? saved : 'group';
}

export function rememberLobbyView(view: LobbyView, store: Store | null = storage()): void {
  try {
    store?.setItem(KEY, view);
  } catch {
    // Storage blocked: the choice lasts for this visit only.
  }
}
