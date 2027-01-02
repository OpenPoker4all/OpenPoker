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

async function lobbyModules(t) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, esbuild: { jsx: 'automatic' },
    // The unrelated Crown promotion needs a signed-in app context.
    plugins: [{ name: 'omit-promo', load(id) {
      if (id.endsWith('/CrownSpotlight.tsx')) return 'export const CrownSpotlight = () => null;';
    } }],
    server: { middlewareMode: true, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  return vite;
}

test('Final Day Info describes qualification and carried chips without offering another registration', async t => {
  // Load the actual Info tab model, including its browser-style module imports.
  const vite = await lobbyModules(t);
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

test('desktop and mobile lists show qualifying finals separately from real freerolls', async t => {
  const vite = await lobbyModules(t);
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DEFAULT_TOURNAMENT_FILTERS: filters, filterTournaments, registrationOpen } =
    await vite.ssrLoadModule('/src/lib/tournamentFilters.ts');
  const { eventClock } = await vite.ssrLoadModule('/src/lib/mobileLobby.ts');
  const { TournamentReferenceList } = await vite.ssrLoadModule('/src/components/tournaments/TournamentReferenceList.tsx');
  const { MobileEvents } = await vite.ssrLoadModule('/src/components/mobile/MobileEvents.tsx');
  const flight = { id: 'a', name: 'Day 1', phase_type: 'day1', status: 'registering', start_at: '2099-01-01T10:00:00Z',
    mode: 'STANDARD', buyin: 0, fee: 0, gtd: 5000, entrants: 2, max_players: 80 };
  const final = { ...flight, id: 'b', name: 'Final Day', phase_type: 'final' };
  const query = { ...filters, registered: [], nowMs: Date.now() };
  const render = (component, event, registered = []) => renderToStaticMarkup(createElement(component, {
    list: [event], registered, filters, busy: null, balance: 0, playBalance: 0, featured: [],
  }));
  await t.test('both freeroll selectors exclude finals, which remain visible under Phased', () => {
    for (const filter of [{ buyin: 'free' }, { category: 'ggmasters' }, { status: 'registering' }])
      assert.deepEqual(filterTournaments([flight, final], { ...query, ...filter }), [flight]);
    assert.deepEqual(filterTournaments([flight, final], { ...query, category: 'phased' }), [flight, final]);
    assert.equal(registrationOpen(final, query.nowMs), false);
    assert.equal(registrationOpen(flight, query.nowMs), true);
  });
  await t.test('only a qualifier can play and a final never advertises late entry', () => {
    const running = { ...final, status: 'running', start_at: new Date(query.nowMs - 1000).toISOString(), late_reg: 15 };
    assert.equal(eventClock(final, query.nowMs).label, 'Scheduled');
    assert.equal(eventClock(running, query.nowMs).tone, 'run');
    assert.equal(registrationOpen(running, query.nowMs), false);
    assert.equal(eventClock({ ...running, phase_type: 'day1' }, query.nowMs).tone, 'late');
    const action = (event, registered = []) => render(TournamentReferenceList, event, registered)
      .match(/<button[^>]*class="tref-btn primary"[^>]*>[^<]+<\/button>/)?.[0] ?? '';
    assert.match(action(final), /disabled[^>]*>Qualify via Day 1</);
    assert.match(action(running), /disabled[^>]*>Qualify via Day 1</);
    assert.match(action(final, [final.id]), /disabled[^>]*>Qualified</);
    assert.match(action(running, [final.id]), /primary">Play</);
    assert.match(action(flight), /primary">Register</);
    assert.match(action(flight, [flight.id]), /disabled[^>]*>Registered</);
    assert.match(action({ ...running, phase_type: 'day1' }, [running.id]), /primary">Play</);
  });
  for (const [component, row, label] of [[TournamentReferenceList, /class="tref-buyin[^"]*"[^>]*>(.*?)<\/div>/, 'Via Day 1'],
    [MobileEvents, /class="me-info"[^>]*>(.*?)<span class="me-entrants"/, 'By qualification']]) {
    await t.test(component.name, () => {
      const entry = event => render(component, event).match(row)?.[1] ?? '';
      assert.match(entry(flight), /Freeroll/);
      assert.doesNotMatch(entry({ ...flight, fee: 100 }), /Freeroll/);
      for (const buyin of [0, 1000]) {
        const markup = entry({ ...final, buyin, fee: buyin / 10 });
        assert.ok(markup.includes(label), markup);
        assert.doesNotMatch(markup, /Freeroll|Buy-in/);
      }
    });
  }
});

test('flight prizes, capacity and the mobile promotion reflect available entries', async t => {
  const vite = await lobbyModules(t);
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DEFAULT_TOURNAMENT_FILTERS: filters } = await vite.ssrLoadModule('/src/lib/tournamentFilters.ts');
  const { TournamentReferenceList } = await vite.ssrLoadModule('/src/components/tournaments/TournamentReferenceList.tsx');
  const { MobileEvents } = await vite.ssrLoadModule('/src/components/mobile/MobileEvents.tsx');
  const render = (component, list) => renderToStaticMarkup(createElement(component, {
    list, registered: [], filters, busy: null, balance: 0, playBalance: 0, featured: [],
  }));
  const event = { id: 'a', name: 'Spring', status: 'registering', start_at: '2099-01-01T10:00:00Z',
    mode: 'STANDARD', buyin: 0, fee: 0, gtd: 50000, entrants: 2, max_players: 80, play_money: 1, payout_curve: 'gg' };
  const full = { ...event, max_players: 2 };
  await t.test('only independently paid events contribute to Guarantees', () => {
    const flight = { ...event, phase_type: 'day1', day1_advance_pct: 12, phase_group: 'spring' };
    const final = { ...event, id: 'b', phase_type: 'final', phase_group: 'spring' };
    const desktop = list => render(TournamentReferenceList, list);
    assert.match(desktop([flight, final]), /Guarantees<\/span><b[^>]*>50K</);
    assert.match(desktop([flight, final, { ...event, id: 'c' }]), /Guarantees<\/span><b[^>]*>100K</);
    for (const component of [TournamentReferenceList, MobileEvents]) {
      const row = render(component, [flight]);
      assert.match(row, /12%/);
      assert.doesNotMatch(row, /50,000/);
    }
  });
  await t.test('a full event has a disabled desktop action', () => {
    assert.match(render(TournamentReferenceList, [full]), /class="tref-btn primary" disabled[^>]*>Full</);
  });
  await t.test('the phone cannot promote a full or closed event', () => {
    const promo = list => render(MobileEvents, list).includes('me-hero--promo');
    assert.equal(promo([full]), false);
    assert.equal(promo([{ ...event, status: 'cancelled' }]), false);
    assert.equal(promo([{ ...event, status: 'running', start_at: '2000-01-01T00:00:00Z', late_reg: 15 }]), false);
    assert.equal(promo([{ ...event, phase_type: 'final' }]), false);
    assert.equal(promo([full, { ...event, id: 'b' }]), true);
  });
});

test('the full lobby renders qualification, seat capacity and cancellation eligibility', async t => {
  const vite = await lobbyModules(t);
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ActionButton } = await vite.ssrLoadModule('/src/components/tournaments/TournamentLobby.tsx');
  const { PrizePanel, RulesPanel } = await vite.ssrLoadModule('/src/components/tournaments/TournamentLobbyPanels.tsx');
  const { statusLabel } = await vite.ssrLoadModule('/src/lib/tournamentLobby.ts');
  const event = { ...pko, mode: 'STANDARD', status: 'registering', start_at: new Date(Date.now() + 300000).toISOString() };
  const button = (entry, registered) => renderToStaticMarkup(createElement(ActionButton,
    { t: entry, registered, busy: false, d: { lateReg: { open: false, full: true } } }));
  assert.match(button(event, false), /disabled[^>]*>Full</);
  assert.match(button({ ...event, unreg_cutoff_min: 10 }, true), /disabled[^>]*>Unregister<.*Cancellation closed 10 min/);
  assert.doesNotMatch(button({ ...event, unreg_cutoff_min: 2 }, true), /disabled|Cancellation closed/);
  assert.doesNotMatch(button({ ...event, phase_type: 'final' }, true), /Unregister/);
  assert.equal(statusLabel({ ...event, phase_type: 'final' }, null), 'Scheduled');
  const flight = { ...event, phase_type: 'day1', day1_advance_pct: 12, day1_carry_mode: 'combine', gtd: 50000 };
  const stale = { tournament: flight, prizePool: 50000, payouts: [{ place: 1, amount: 50000 }] };
  for (const [component, props] of [[PrizePanel, { d: stale }], [RulesPanel, { t: flight }]]) {
    const html = renderToStaticMarkup(createElement(component, props));
    assert.match(html, /top 12% advance.*stacks are combined.*paid in the final/);
    assert.doesNotMatch(html, /1st|place paid|Prizes go to the last/);
  }
});
