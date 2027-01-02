// The PKO rows of the tournament lobby's Info tab for a progressive knockout (PKO) event: GG shows the total
// bounty and the highest bounty still in play.
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { pkoBountyRows, bountyEntryRule, mysteryEnvelopeValue } from '../src/lib/pkoLobby.ts';

const infoRows = (t, d) => pkoBountyRows(t, d, (n) => n.toLocaleString('en-US'));

const pko = { id: 'p', mode: 'BOUNTY', bounty_variant: 'pko', payout_curve: 'gg', buyin: 1000, fee: 100, bounty: 500,
  starting_stack: 10000, entrants: 12, max_players: 100, start_at: '2026-12-04T12:00:00Z', status: 'running', play_money: 1 };
const row = (rows, label) => rows.find((r) => r.label === label)?.value;

test('a PKO lobby shows the bounty pool and the highest bounty in play', () => {
  const rows = infoRows(pko, { bounties: { highest: 2250, inPlay: 4000 } });
  assert.match(row(rows, 'Total Bounty'), /6,000/);
  assert.match(row(rows, 'Highest Bounty'), /2,250/);
});

test('before the start there is no highest bounty yet, only the pool', () => {
  const rows = infoRows({ ...pko, status: 'registering' }, null);
  assert.match(row(rows, 'Total Bounty'), /6,000/);
  assert.equal(row(rows, 'Highest Bounty'), undefined);
});

test('Mystery and regular events have neither row', () => {
  assert.equal(row(infoRows({ ...pko, mode: 'MYSTERY', bounty_variant: null }, null), 'Total Bounty'), undefined);
  assert.equal(row(infoRows({ ...pko, mode: 'STANDARD', bounty: 0, bounty_variant: null }, null), 'Total Bounty'), undefined);
});

test('a bounty event states how each entry splits between prizes, bounties and the fee', () => {
  const fmt = (n) => n.toLocaleString('en-US') + ' chips';
  assert.equal(bountyEntryRule({ mode: 'BOUNTY', bounty_variant: 'pko', buyin: 1000, fee: 100, bounty: 500 }, fmt),
    'Each entry costs 1,100 chips: 500 chips goes to the prize pool, 500 chips to bounties, and 100 chips is the fee.');
  assert.match(bountyEntryRule({ mode: 'MYSTERY', payout_curve: 'gg', buyin: 1000, fee: 0, bounty: 400 }, fmt), /600 chips goes to the prize pool, 400 chips to bounties/);
  assert.equal(bountyEntryRule({ mode: 'BOUNTY', bounty_variant: 'pko', ruleset: 'play_short_deck_pko', buyin: 1000, fee: 100, bounty: 500 }, fmt), null);
  assert.equal(bountyEntryRule({ mode: 'STANDARD', buyin: 1000, fee: 100, bounty: 0 }, fmt), null);
});

test('the Mystery envelopes row follows the live pool on the GG curve', () => {
  const fmt = (n) => n.toLocaleString('en-US');
  const gg = { mode: 'MYSTERY', payout_curve: 'gg', status: 'running' };
  assert.equal(mysteryEnvelopeValue(gg, { mysteryPool: { remainingCount: 7, highestRemaining: 2000 } }, fmt), '7 left · largest 2,000');
  assert.equal(mysteryEnvelopeValue(gg, { mysteryPool: { remainingCount: 0, highestRemaining: 0 } }, fmt), 'None remaining');
  assert.equal(mysteryEnvelopeValue(gg, {}, fmt), 'Open in the money');
  assert.equal(mysteryEnvelopeValue({ ...gg, status: 'completed' }, null, fmt), 'None remaining');
  const house = { mode: 'MYSTERY', status: 'registering' };
  assert.equal(mysteryEnvelopeValue(house, { envelopesRemaining: 3, highestRemaining: 900 }, fmt), '3 left · largest 900');
  assert.equal(mysteryEnvelopeValue(house, {}, fmt), 'Set after registration closes');
});

test('Final Day Info describes qualification and carried chips without offering another registration', async t => {
  // Load the actual Info tab model, including its browser-style module imports.
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true } });
  t.after(() => vite.close());
  const { infoRows: lobbyRows } = await vite.ssrLoadModule('/src/lib/tournamentLobby.ts');
  const event = { ...pko, mode: 'STANDARD', bounty_variant: '', bounty: 0, entrants: 2,
    phase_type: 'final', reentry_max: 0, rebuy_max: 0, unreg_cutoff_min: 2, early_bird_pct: 10 };
  const detail = { structure: [{ bb: 100, minutes: 8 }], lateReg: { open: false }, tables: [], payouts: [] };
  for (const status of ['registering', 'running', 'completed']) {
    for (const buyin of [0, 1000]) {
      const rows = lobbyRows({ ...event, status, buyin, fee: buyin / 10 }, detail);
      assert.equal(row(rows, 'Entry'), 'By qualification');
      assert.equal(row(rows, 'Starting Stack'), 'Carried from Day 1');
      assert.equal(row(rows, 'Qualifiers'), '2');
      for (const label of ['Buy-in', 'Buy-in Split', 'Entries', 'Late Reg.', 'Unregister Cutoff', 'Early Bird', 'Re-Entry'])
        assert.equal(row(rows, label), undefined, label);
      assert.equal(row(rows, 'Blind Interval'), '8 minutes');
    }
  }
  const { RulesPanel } = await vite.ssrLoadModule('/src/components/tournaments/TournamentLobbyPanels.tsx');
  const { renderToStaticMarkup } = await import('react-dom/server');
  for (const [mode, expected] of [['best', /largest qualifying stack/], ['combine', /qualifying stacks are combined/]]) {
    const rules = renderToStaticMarkup(RulesPanel({ t: { ...event, day1_carry_mode: mode } }));
    assert.doesNotMatch(rules, /Everyone starts with the same stack/);
    assert.match(rules, expected);
  }
  const flight = lobbyRows({ ...event, phase_type: 'day1' }, detail);
  assert.match(row(flight, 'Starting Stack'), /10,000 tournament chips/);
  assert.ok(row(flight, 'Buy-in Split'));
  assert.match(row(flight, 'Entries'), /one stack per registration/);
  assert.ok(row(flight, 'Unregister Cutoff'));
});
