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

test('lobby distinguishes cancelled, paused and delayed starts', async t => {
  const vite = await lobbyModules(t);
  const { statusLabel } = await vite.ssrLoadModule('/src/lib/tournamentLobby.ts');
  const now = Date.parse('2026-12-04T12:00:00Z');
  const base = { status: 'registering', phase_type: 'day1', start_at: '2026-12-04T11:59:40Z' };
  assert.equal(statusLabel({ ...base, status: 'cancelled' }, null, now), 'Cancelled');
  assert.equal(statusLabel({ ...base, status: 'paused' }, null, now), 'Paused');
  assert.equal(statusLabel(base, null, now), 'Starting');
});

test('satellites for a later edition do not advertise the earlier target or appear as its feeders', async t => {
  const vite = await lobbyModules(t);
  const { SatellitesPanel } = await vite.ssrLoadModule('/src/components/tournaments/TournamentLobbyPanels.tsx');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const target = { id: 't9', name: 'Sunday Major', status: 'registering', start_at: '2027-01-02T15:27:00Z' };
  const sat = { id: 'sat-mid', name: 'Step', mode: 'SATELLITE', status: 'registering',
    ticket: 'Sunday Major', target_tournament_id: target.id, start_at: '2027-01-03T01:27:00Z' };
  const panel = event => renderToStaticMarkup(createElement(SatellitesPanel, { t: event, all: [sat, target] }));
  assert.match(panel(sat), /later edition/i);
  assert.doesNotMatch(panel(sat), /Open target/);
  assert.doesNotMatch(panel(target), /Step/);
  target.start_at = sat.start_at;
  assert.match(panel(sat), /later edition/i);
  target.start_at = '2027-01-03T15:27:00Z';
  assert.match(panel(sat), /Open target: Sunday Major/);
  assert.match(panel(target), /Step/);
});

test('registration help respects closed, full, zero-minute and open windows', async t => {
  const vite = await lobbyModules(t);
  const { infoRows } = await vite.ssrLoadModule('/src/lib/tournamentLobby.ts');
  const event = { ...pko, mode: 'STANDARD', status: 'registering' };
  const lateReg = { minutes: 30, open: true, endsAt: Date.now() + 1800000, closesAtLevel: 4, full: false };
  const late = (patch, status = 'registering') => infoRows({ ...event, status },
    { structure: [], tables: [], payouts: [], lateReg: { ...lateReg, ...patch } }).find(r => r.label === 'Late Reg.');
  assert.match(late({}).explain.body, /still register until/);
  assert.match(late({ open: false }, 'running').explain.body, /closed/i);
  assert.match(late({ open: false, full: true }).explain.body, /full/i);
  assert.equal(late({ minutes: 0 }).value, 'None');
  assert.match(late({ minutes: 0 }).explain.body, /before the start/i);
  assert.doesNotMatch(late({ minutes: 0 }).explain.body, /level 4/i);
});

test('synchronized break help uses the published clock, including a partial first hour', async t => {
  const vite = await lobbyModules(t);
  const { explainers, timeOf } = await vite.ssrLoadModule('/src/lib/tournamentLobby.ts');
  const start = Date.parse('2027-01-02T05:25:00Z');
  const event = { ...pko, start_at: new Date(start).toISOString(), status: 'registering',
    break_every_min: 60, break_len_min: 5, break_sync_min: 55 };
  const nextBreakAt = start + 30 * 60000;
  const help = explainers(event, { structure: [], breaks: { nextBreakAt }, lateReg: {} }).blinds.body;
  assert.match(help, /:55/);
  assert.ok(help.includes(timeOf(nextBreakAt)));
  assert.doesNotMatch(help, /after every 55/);
});

test('blind help follows the advertised ante mode', async t => {
  const vite = await lobbyModules(t);
  const { explainers } = await vite.ssrLoadModule('/src/lib/tournamentLobby.ts');
  const event = { ...pko, ruleset: 'standard' };
  assert.match(explainers(event, { structure: [{ ante: 0 }], breaks: {}, lateReg: {} }).blinds.body, /no antes/i);
  assert.match(explainers(event, { structure: [{ level: 2, ante: 100 }], breaks: {}, lateReg: {} }).blinds.body, /big-blind ante/i);
});

test('AoF Step describes hand-based levels in info and help', async t => {
  const vite = await lobbyModules(t);
  const { explainers, infoRows } = await vite.ssrLoadModule('/src/lib/tournamentLobby.ts');
  const event = { ...pko, structure_type: 'aof_step' };
  const detail = { structure: [{ hands: 1, minutes: 1, bb: 100, ante: 0 }], tables: [], payouts: [], breaks: {}, lateReg: {}, clock: null };
  assert.match(explainers(event, detail).blinds.body, /rise every hand/i);
  assert.equal(infoRows(event, detail).find(r => r.label === 'Blind Interval').value, 'Every hand');
});

test('desktop deadlines include the date only when they cross local midnight', async t => {
  const vite = await lobbyModules(t);
  const { deadlineText } = await vite.ssrLoadModule('/src/components/tournaments/TournamentReferenceList.tsx');
  const event = { start_at: new Date(2027, 0, 3, 23, 50).toISOString(), late_reg: 30 };
  assert.match(deadlineText(event), /04 Jan.*00:20/);
  assert.equal(deadlineText({ ...event, late_reg: 5 }), '23:55');
  assert.equal(deadlineText({ ...event, entry_closes_at: new Date(2027, 0, 3, 23, 58).getTime() }), '23:58');
});
