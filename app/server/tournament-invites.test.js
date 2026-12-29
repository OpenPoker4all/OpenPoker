import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INVITES_KEY, keptInvite, rememberInvite } from '../src/lib/tournamentInvites.ts';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

/** A tab's session storage: it outlives a reload of the page, not the tab. */
function tabStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, String(value)); } };
}

test('an invitation outlives closing the lobby and reloading, for the account that opened it', () => {
  const storage = tabStorage();
  rememberInvite(7, 'crown-2', 'tok-a', storage);
  assert.equal(keptInvite(7, 'crown-2', storage), 'tok-a');
  assert.equal(keptInvite(7, 'crown-3', storage), undefined, 'only for the tournament it names');
});

test('another account never sends an invitation it did not open', () => {
  const storage = tabStorage();
  rememberInvite(7, 'crown-2', 'tok-a', storage);
  rememberInvite(null, 'crown-4', 'tok-guest', storage);
  assert.equal(keptInvite(8, 'crown-2', storage), undefined);
  assert.equal(keptInvite(8, 'crown-4', storage), undefined, 'a signed-out link is not adopted by whoever signs in');
  assert.equal(keptInvite(null, 'crown-4', storage), 'tok-guest', 'the signed-out visitor can still take it to sign in');
});

test('a newer link for the same tournament replaces the older invitation', () => {
  const storage = tabStorage();
  rememberInvite(7, 'crown-2', 'tok-old', storage);
  rememberInvite(7, 'crown-2', 'tok-new', storage);
  assert.equal(keptInvite(7, 'crown-2', storage), 'tok-new');
});

test('only the 20 newest invitations are kept', () => {
  const storage = tabStorage();
  for (let i = 0; i < 25; i += 1) rememberInvite(7, `event-${i}`, `tok-${i}`, storage);
  assert.equal(Object.keys(JSON.parse(storage.getItem(INVITES_KEY))).length, 20);
  assert.equal(keptInvite(7, 'event-4', storage), undefined);
  assert.equal(keptInvite(7, 'event-24', storage), 'tok-24');
});

test('unreadable or full storage never breaks registration', () => {
  const corrupt = tabStorage({ [INVITES_KEY]: '{not json' });
  assert.equal(keptInvite(7, 'crown-2', corrupt), undefined);
  rememberInvite(7, 'crown-2', 'tok-a', corrupt);
  assert.equal(keptInvite(7, 'crown-2', corrupt), 'tok-a', 'a corrupt record is replaced');
  const wrongShape = tabStorage({ [INVITES_KEY]: JSON.stringify({ '7:crown-2': 42 }) });
  assert.equal(keptInvite(7, 'crown-2', wrongShape), undefined);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.doesNotThrow(() => rememberInvite(7, 'crown-2', 'tok-a', full));
});

test('an invitation the storage refuses to save is still sent from this page', () => {
  const values = new Map();
  let full = true;
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { if (full) throw new Error('QuotaExceededError'); values.set(key, value); } };
  rememberInvite(7, 'crown-2', 'tok-a', storage);
  assert.equal(keptInvite(7, 'crown-2', storage), 'tok-a', 'Register still sends the link it was opened with');
  assert.equal(keptInvite(8, 'crown-2', storage), undefined, 'and only for that account');
  full = false;
  rememberInvite(7, 'crown-2', 'tok-b', storage);
  assert.equal(keptInvite(7, 'crown-2', storage), 'tok-b', 'a newer link saved later wins');
  assert.equal(keptInvite(7, 'crown-2', tabStorage(Object.fromEntries(values))), 'tok-b', 'and survives a reload');
});

test('Tournaments sends the account an invitation was kept for, so the server can refuse another', () => {
  const page = fs.readFileSync(path.join(SRC, 'pages/Tournaments.tsx'), 'utf8');
  const api = fs.readFileSync(path.join(SRC, 'lib/api.ts'), 'utf8');
  assert.match(page, /await api\.registerTourney\(t\.id, invite \? \{ token: invite, holder: user\.id \} : undefined, entry, startStacks, t\.entryTicket\?\.id\);/);
  assert.match(api, /registerTourney: \(id: string, invite\?: \{ token: string; holder: number \}/);
  assert.match(api, /\.\.\.\(invite \? \{ invite: invite\.token, inviteHolder: invite\.holder \} : \{\}\)/);
});

test('Tournaments keeps invitations per account instead of in one shared slot', () => {
  const page = fs.readFileSync(path.join(SRC, 'pages/Tournaments.tsx'), 'utf8');
  assert.doesNotMatch(page, /linkedInvite/);
  assert.match(page, /const inviteFor = \(id: string\) => keptInvite\(user\?\.id \?\? null, id\);/);
  assert.match(page, /if \(id && invite\) rememberInvite\(user\?\.id \?\? null, id, invite\);\s*\}, \[route, user\?\.id\]\);/,
    'a link is kept for whoever is signed in when it is shown, including after signing in from it');
});
