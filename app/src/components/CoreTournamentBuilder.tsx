import { useState } from 'react';
import {
  CORE_SPEEDS, optionsOf, satelliteTargets, withOption, withSpeed,
  type CoreForm, type CoreType, type Day1CarryMode, type Reloads,
  CORE_GAMES, withGame, tableSizesFor, bountySplit, multiDayProblem, timeLimitAllowed, timeLimitProblem, withTimeLimit, earlyBirdOn, earlyBirdStack, withEarlyBird, EARLY_BIRD_RANGE, fftOn, withFeaturedFinalTable, FFT_HANDS_RANGE, TIME_LIMIT_RANGE, SURVIVOR_RANGE, satelliteMinimumEntries, satelliteFundingProblem, reentryProblem, withBuyin, N_STACK_CHOICES, MAX_TOURNAMENT_PLAYERS,
} from '../lib/coreTournament';
import { Card, NumberBox, Segmented, Slider, Stepper, Toggle } from './core-builder-controls';
import './core-tournament-builder.css';

type Support = Partial<Record<CoreType, { supported: boolean; reason: string }>>;
type HostedEvent = { id: string; name: string; mode: string; status: string; play_money?: number; start_at: string; buyin?: number; fee?: number; ruleset?: string | null; phase_type?: string | null };

const chips = (n: number) => n.toLocaleString('en-GB');
const minutes = (n: number) => (n === 0 ? 'Off' : `${n} min`);
const MODES = [{ key: 'regular', label: 'Regular' }, { key: 'satellite', label: 'Satellite' }, { key: 'shootout', label: 'Shootout' }, { key: 'aof', label: 'All-in or Fold' }, { key: 'flipout', label: 'Flipout' }] as const;
const BOUNTY_KINDS = [{ key: 'pko', label: 'Progressive' }, { key: 'knockout', label: 'Knockout' }, { key: 'mystery', label: 'Mystery' }] as const;
const BOUNTY_HINTS = {
  pko: 'Half of each bounty won is paid at once; half is added to your own bounty.',
  knockout: 'Each bounty is a fixed prize, paid whole to whoever knocks that player out. The winner keeps their own.',
  mystery: 'Bounty shares fund hidden prizes, drawn when you knock someone out in the money.',
} as const;
const CARRY_MODES: ReadonlyArray<{ key: Day1CarryMode; label: string }> = [
  { key: 'best', label: 'Best stack' }, { key: 'combine', label: 'Combine' },
];
const RELOADS: ReadonlyArray<{ key: string; label: string }> = [
  ...[1, 2, 3, 5].map((n) => ({ key: String(n), label: String(n) })), { key: 'unlimited', label: 'Unlimited' },
];
const reloadKey = (r: Reloads) => String(r === 0 ? 1 : r);
const reloadOf = (key: string): Reloads => (key === 'unlimited' ? 'unlimited' : Number(key));

/**
 * The organizer's create-tournament form. Laid out as a column of setting cards with a game mode,
 * sliders and switches; the six core types come from the Re-entry, Rebuy and Bounty switches.
 * Play Money only for now.
 */
export function CoreTournamentBuilder({ form, onChange, support, events, playMoney }: {
  form: CoreForm; onChange: (next: CoreForm) => void; support?: Support; events: HostedEvent[]; playMoney: boolean;
}) {
  const [advancedOpen, setAdvancedOpen] = useState(true);
  const split = bountySplit(form);
  const set = <K extends keyof CoreForm>(key: K, value: CoreForm[K]) => onChange({ ...form, [key]: value });
  const opts = optionsOf(form);
  // The GG phased Day 1 -> Final engine runs freezeout, re-entry and rebuy events only.
  const singleDay = opts.bounty || opts.nstack || opts.mode !== 'regular' || (timeLimitAllowed(form) && form.time_limit_min > 0) || earlyBirdOn(form) || fftOn(form);
  const startMs = Date.parse(form.start_at);
  const targets = satelliteTargets(events, Number.isFinite(startMs) ? startMs : Date.now());
  const target = targets.find((e) => e.id === form.target_tournament_id);
  const closed = support?.[form.type]?.supported === false ? support[form.type]?.reason : undefined;

  if (!playMoney) {
    return <p className="ctb-closed muted small">{support?.freezeout?.reason || 'Core tournament types open for Play Money first.'} Switch to Play Money to use them.</p>;
  }

  return (
    <div className="ctb">
      <label className="ctb-title">
        <span className="sr-only">Tournament name</span>
        <input value={form.name} maxLength={60} placeholder="Tournament name" onChange={(e) => set('name', e.target.value)} />
      </label>

      <Card title="Game">
        {opts.mode === 'aof' || opts.mode === 'flipout'
          ? <p className="ctb-hint">{opts.mode === 'aof' ? 'All-in or Fold' : 'Flipout'} is played as Hold'em.</p>
          : <>
            <Segmented label="Game" value={form.game} options={CORE_GAMES} onChange={(v) => onChange(withGame(form, v))} />
            <p className="ctb-hint">{CORE_GAMES.find((g) => g.key === form.game)?.blurb}</p>
          </>}
      </Card>

      <Card title="Game Mode">
        <Segmented label="Game mode" value={opts.mode} options={MODES} onChange={(v) => onChange(withOption(form, 'mode', v))} />
        {opts.mode === 'satellite' && <>
          <label className="ctb-box ctb-box-wide">
            <span>Seats into</span>
            <select value={form.target_tournament_id} onChange={(e) => set('target_tournament_id', e.target.value)} disabled={!targets.length}>
              <option value="">{targets.length ? 'Choose your event' : 'No eligible event yet'}</option>
              {targets.map((e) => <option key={e.id} value={e.id}>{e.name} · {new Date(e.start_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</option>)}
            </select>
          </label>
          {satelliteFundingProblem(form, target) && <p className="ctb-hint" role="alert">{satelliteFundingProblem(form, target)}</p>}
          <p className="ctb-hint">{target
            ? `Each seat is worth ${chips(Number(target.buyin || 0) + Number(target.fee || 0))} play chips. Winners are registered in ${target.name} automatically. Starts with at least ${satelliteMinimumEntries(form, target)} entries, enough to fund one seat; otherwise it is cancelled and refunded.`
            : 'The target is one of your later Play Money tournaments with a positive entry cost (buy-in plus fee).'}</p>
        </>}
      </Card>

      <Card title="Total Buy-in" aside={<b className="ctb-total">{chips(form.buyin + form.fee)}</b>}>
        <div className="ctb-pair">
          <NumberBox label="Prize" value={form.buyin} onChange={(v) => onChange(withBuyin(form, v))} />
          <span className="ctb-plus">+</span>
          <NumberBox label="Fee" value={form.fee} onChange={(v) => set('fee', v)} />
        </div>
        {split && <p className="ctb-hint" role={split.problem ? 'alert' : undefined}>{split.problem ?? `${chips(split.prize)} prize pool + ${chips(split.bounty)} bounty + ${chips(split.fee)} fee`}</p>}
      </Card>

      <Card title="Table Size" aside={<Stepper label="Seats" value={form.table_size} values={tableSizesFor(form)} format={(v) => `${v} Max`} onChange={(v) => set('table_size', v)} />} />

      <Card title="Max Players">
        <Slider label="Maximum players" value={form.max_players} min={2} max={MAX_TOURNAMENT_PLAYERS} step={1} format={chips} onChange={(v) => set('max_players', v)} />
      </Card>

      {opts.mode === 'aof'
        ? <Card title="Stack & Blinds">
          <p className="ctb-hint">80 chips each, 8 big blinds at 5/10. Blinds go up every hand, with no ante or breaks.</p>
        </Card>
        : <>
          <Card title="Starting Chips">
            <Slider label="Starting chips" value={form.starting_stack} min={1000} max={100000} step={1000} format={chips} onChange={(v) => set('starting_stack', v)} />
          </Card>

          {opts.mode === 'flipout'
            ? <Card title="Blind Structure">
              <p className="ctb-hint">Everyone is all-in before the flop every hand, so the blinds never change the odds. A Flipout is usually over in minutes.</p>
            </Card>
            : <Card title="Blind Structure">
            <Segmented label="Blind structure" value={form.speed} options={CORE_SPEEDS} onChange={(v) => onChange(withSpeed(form, v))} />
            <Slider label="Blind level length" caption="Blind Level Up" value={form.blind_speed} min={1} max={30} step={1} format={(v) => `${v} min`} onChange={(v) => set('blind_speed', v)} />
          </Card>}
        </>}

      <Card title="Start Time">
        <input className="ctb-input" type="datetime-local" value={form.start_at} onChange={(e) => set('start_at', e.target.value)} />
      </Card>

      <Card title="Late Registration">
        {opts.mode === 'shootout' || opts.mode === 'aof' || opts.mode === 'flipout'
          ? <p className="ctb-hint">{opts.mode !== 'shootout' ? 'None: the field is set when it starts.' : 'None: a shootout\'s tables are set when it starts.'}</p>
          : <>
            <Slider label="Late registration" value={form.late_reg} min={0} max={300} step={5} format={minutes} onChange={(v) => set('late_reg', v)} />
            <p className="ctb-hint">Closes early once the field reaches the money.</p>
          </>}
      </Card>

      <button type="button" className="ctb-advanced" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(!advancedOpen)}>
        <span aria-hidden>{advancedOpen ? '⌃' : '⌄'}</span> Advanced Options
      </button>

      {advancedOpen && <div className="ctb-adv">
        {opts.mode === 'regular' && <>
          <Card title="Bounty" aside={<Toggle label="Bounty" on={opts.bounty} disabled={opts.nstack} onChange={(v) => onChange(withOption(form, 'bounty', v))} />}>
            {opts.bounty && <>
              <Segmented label="Bounty kind" value={opts.bountyKind} options={BOUNTY_KINDS} onChange={(v) => onChange(withOption(form, 'bountyKind', v))} />
              <NumberBox label="Bounty share of the prize" value={form.bounty} min={1} onChange={(v) => set('bounty', Math.min(v, Math.max(1, form.buyin - 1)))} />
              <p className="ctb-hint">{BOUNTY_HINTS[opts.bountyKind]}</p>
            </>}
          </Card>

          <Card title="Re-Entry" aside={<Toggle label="Re-entry" on={opts.reentry} disabled={opts.rebuy || opts.nstack} onChange={(v) => onChange(withOption(form, 'reentry', v))} />}>
            {opts.reentry && <>
              <div className="ctb-sub">Re-entries per player</div>
              <Segmented label="Re-entries per player" value={reloadKey(form.reentry_max)} options={RELOADS} onChange={(v) => set('reentry_max', reloadOf(v))} />
              <p className="ctb-hint" role={reentryProblem(form) ? 'alert' : undefined}>{reentryProblem(form) ?? `Each re-entry costs ${chips(form.buyin + form.fee)} play chips, open until late registration ends.`}</p>
            </>}
          </Card>

          <Card title="N-Stack" aside={<Toggle label="N-Stack" on={opts.nstack} disabled={opts.bounty || opts.reentry || opts.rebuy} onChange={(v) => onChange(withOption(form, 'nstack', v))} />}>
            {opts.nstack && <>
              <div className="ctb-sub">Stacks per player</div>
              <Stepper label="Stacks" value={form.n_stacks} values={N_STACK_CHOICES} format={(v) => `${v} stacks`} onChange={(v) => set('n_stacks', v)} />
              <p className="ctb-hint">{`One buy-in gives ${form.n_stacks} stacks of ${chips(form.starting_stack)}. Each player picks how many to start with; the rest are added when late registration ends.`}</p>
            </>}
          </Card>

          <Card title="Rebuy & Add-on" aside={<Toggle label="Rebuy and add-on" on={opts.rebuy} disabled={opts.bounty || opts.nstack} onChange={(v) => onChange(withOption(form, 'rebuy', v))} />}>
            {opts.rebuy && <>
              <div className="ctb-sub">Rebuys per player</div>
              <Segmented label="Rebuys per player" value={reloadKey(form.rebuy_max)} options={RELOADS} onChange={(v) => set('rebuy_max', reloadOf(v))} />
              <div className="ctb-grid">
                <NumberBox label="Rebuys until level" value={form.rebuy_until_level} min={1} onChange={(v) => set('rebuy_until_level', v)} />
                <NumberBox label="Rebuy price" value={form.rebuy_cost} onChange={(v) => set('rebuy_cost', v)} />
                <NumberBox label="Rebuy chips" value={form.rebuy_chips} min={100} onChange={(v) => set('rebuy_chips', v)} />
                <NumberBox label="Add-on chips (0 = none)" value={form.addon_chips} onChange={(v) => set('addon_chips', v)} />
                {form.addon_chips > 0 && <NumberBox label="Add-on price" value={form.addon_cost} onChange={(v) => set('addon_cost', v)} />}
              </div>
              <p className="ctb-hint">The add-on is sold once per player, during the first break that starts at or after the last rebuy level.</p>
            </>}
          </Card>

          {(form.type === 'freezeout' || form.type === 'reentry' || form.type === 'pko') && <Card title="Time Limit" aside={<Toggle label="Time limit" on={timeLimitAllowed(form) && form.time_limit_min > 0} disabled={form.multi_day} onChange={(v) => onChange(withTimeLimit(form, v))} />}>
            {form.multi_day && <p className="ctb-hint">A multi-day event cannot have a time limit.</p>}
            {timeLimitAllowed(form) && form.time_limit_min > 0 && <>
              <Slider label="Time limit" value={form.time_limit_min} min={TIME_LIMIT_RANGE.min} max={TIME_LIMIT_RANGE.max} step={5} format={minutes} onChange={(v) => set('time_limit_min', v)} />
              <Slider label="Survivors" value={form.survival_top_n} min={SURVIVOR_RANGE.min} max={SURVIVOR_RANGE.max} step={1} format={(v) => `Top ${v}`} onChange={(v) => set('survival_top_n', v)} />
              <p className="ctb-hint" role={timeLimitProblem(form) ? 'alert' : undefined}>{timeLimitProblem(form) ?? `When ${form.time_limit_min} minutes are up, only the ${form.survival_top_n} biggest stacks play on. Everyone else is out at once, ranked by stack${opts.bounty ? ', and their bounties go into the prize pool' : ''}.`}</p>
            </>}
          </Card>}

          <Card title="Multi-Day (Day 1 → Final)" aside={<Toggle label="Multi-day event" on={form.multi_day && !singleDay} disabled={singleDay} onChange={(v) => set('multi_day', v)} />}>
            {opts.bounty && <p className="ctb-hint">Multi-day phased events are available for standard, re-entry, and rebuy formats (not bounty events yet).</p>}
            {form.multi_day && !singleDay && <>
              <label className="ctb-box ctb-box-wide">
                <span>Final Day start</span>
                <input className="ctb-input" aria-label="Final Day start" type="datetime-local" value={form.final_start_at} onChange={(e) => set('final_start_at', e.target.value)} />
              </label>
              <Slider label="Advance to Final" value={form.day1_advance_pct} min={5} max={50} step={1} format={(v) => `${v}%`} onChange={(v) => set('day1_advance_pct', v)} />
              <div className="ctb-sub">Multi-flight stack carry</div>
              <Segmented label="Multi-flight stack carry" value={form.day1_carry_mode} options={CARRY_MODES} onChange={(v) => set('day1_carry_mode', v)} />
              <p className="ctb-hint" role={multiDayProblem(form) ? 'alert' : undefined}>
                {multiDayProblem(form) ?? `Creates Day 1 and Final Day on the GG phased engine. Day 1 stops at ${form.day1_advance_pct}% remaining; survivors carry their stacks into the Final Day prize pool.`}
              </p>
            </>}
          </Card>
        </>}

        {(opts.mode === 'regular' || opts.mode === 'satellite') && !opts.nstack && <Card title="Early Bird" aside={<Toggle label="Early Bird bonus" on={earlyBirdOn(form)} disabled={form.multi_day} onChange={(v) => onChange(withEarlyBird(form, v))} />}>
          {form.multi_day && <p className="ctb-hint">A multi-day event cannot have an Early Bird bonus.</p>}
          {earlyBirdOn(form) && <>
            <Slider label="Early Bird bonus" value={form.early_bird_pct} min={EARLY_BIRD_RANGE.min} max={EARLY_BIRD_RANGE.max} step={5} format={(v) => `+${v}%`} onChange={(v) => set('early_bird_pct', v)} />
            <p className="ctb-hint">{`Everyone registered before the start begins with ${chips(earlyBirdStack(form))} chips instead of ${chips(form.starting_stack)}. Late registrations and re-entries get the normal stack.`}</p>
          </>}
        </Card>}

        {opts.mode === 'regular' && <Card title="Featured Final Table" aside={<Toggle label="Featured Final Table" on={fftOn(form)} disabled={form.multi_day} onChange={(v) => onChange(withFeaturedFinalTable(form, v))} />}>
          {form.multi_day && <p className="ctb-hint">A multi-day event cannot have a Featured Final Table yet.</p>}
          {fftOn(form) && <>
            <Slider label="Final table level" caption="Blinds up every" value={form.fft_hands_per_level} min={FFT_HANDS_RANGE.min} max={FFT_HANDS_RANGE.max} step={1} format={(v) => `${v} hands`} onChange={(v) => set('fft_hands_per_level', v)} />
            <p className="ctb-hint">{`At the final table, blinds roll back to a 40-100 big blind average, then go up every ${form.fft_hands_per_level} hands. Finalists pick their seats in stack order and play on a chess clock.`}</p>
          </>}
        </Card>}

        {opts.mode !== 'aof' && opts.mode !== 'flipout' && <Card title="Break Time (5 min every hour)" aside={<Toggle label="Break time" on onChange={() => undefined} disabled />}>
          <p className="ctb-hint">All tables break together at :55. Hand-for-hand on the bubble and a top-heavy payout ladder are always on.</p>
        </Card>}
      </div>}

      {closed && <p className="ctb-closed small">{closed}</p>}
    </div>
  );
}
