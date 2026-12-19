// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FREE_WEEK_EDIT_LABEL, FREE_WEEK_HOST_NOTE, FREE_WEEK_HOURS_NOTE, FREE_WEEK_RESCHEDULE_LABEL, FREE_WEEK_START_LABEL, freeWeekCoversHosting, freeWeekTableStatus, freeWeekEditConfirm, freeWeekHostConfirm, freeWeekRescheduleConfirm, freeWeekStartConfirm } from '../src/lib/hostFreeWeek.ts';

const week = (overrides = {}) => ({ days: 7, limit: 500, remaining: 498, available: false, used: true, active: true, started_at: '2026-12-19T12:00:00Z', expires_at: '2026-12-26T12:00:00Z', ...overrides });
const NOW = Date.parse('2026-12-20T09:00:00Z');

test('only an active, unexpired free week makes hosting free', () => {
  assert.equal(freeWeekCoversHosting(week(), NOW), true);
  assert.equal(freeWeekCoversHosting(week({ active: false }), NOW), false);
  assert.equal(freeWeekCoversHosting(week(), Date.parse('2026-12-26T12:00:01Z')), false);
  assert.equal(freeWeekCoversHosting(week({ expires_at: null }), NOW), false);
  assert.equal(freeWeekCoversHosting(null, NOW), false);
  assert.equal(freeWeekCoversHosting(undefined, NOW), false);
});

test('during the free week the host form and its confirmation promise no charge', () => {
  for (const kind of ['cash', 'tournament', 'spin']) {
    assert.match(FREE_WEEK_HOST_NOTE[kind], /free week/);
    assert.doesNotMatch(FREE_WEEK_HOST_NOTE[kind], /\$|debit/);
    const ask = freeWeekHostConfirm(kind, 'Friday Game');
    assert.match(ask, /“Friday Game”/);
    assert.match(ask, /free during your Organizer free week/);
    assert.doesNotMatch(ask, /\$|debit/);
  }
  assert.ok(Object.isFrozen(FREE_WEEK_HOST_NOTE));
  assert.doesNotMatch(FREE_WEEK_START_LABEL, /\$|USD/);
  assert.match(freeWeekStartConfirm('Friday Game'), /^Start “Friday Game”\? Table hours are free during your Organizer free week\.$/);
});

test('editing and rescheduling during the free week quote no fee', () => {
  for (const text of [FREE_WEEK_EDIT_LABEL, FREE_WEEK_RESCHEDULE_LABEL, freeWeekEditConfirm('Friday Game', 'home-2-abc'), freeWeekRescheduleConfirm('Friday Game'), freeWeekRescheduleConfirm('Friday Game', '20 Dec, 21:00')]) {
    assert.doesNotMatch(text, /\$|USD|credits/, text);
  }
  assert.match(freeWeekEditConfirm('Friday Game', 'home-2-abc'), /“Friday Game”.*free during your Organizer free week.*home-2-abc.*NEW immutable Table ID/);
  assert.equal(freeWeekRescheduleConfirm('Friday Game', '20 Dec, 21:00'), 'Reschedule “Friday Game” to 20 Dec, 21:00? It is free during your Organizer free week.');
  const billing = fs.readFileSync(new URL('../src/components/OrganizerBilling.tsx', import.meta.url), 'utf8');
  assert.match(billing, /freeWeekOn \? FREE_WEEK_EDIT_LABEL : 'Edit table \(\$2 · New ID\)'/);
  assert.match(billing, /freeWeekOn \? freeWeekEditConfirm\(table\.name, table\.id\)/);
  assert.match(billing, /freeWeekOn \? freeWeekRescheduleConfirm\(table\.name\)/);
  assert.match(billing, /freeWeekOn \? freeWeekRescheduleConfirm\(tournament\.name, when\(startAt\)\)/);
  assert.equal(billing.match(/freeWeekOn \? FREE_WEEK_RESCHEDULE_LABEL/g)?.length, 2, 'both Reschedule buttons');
});

test('starting a cash table during the free week shows no hourly price', () => {
  const billing = fs.readFileSync(new URL('../src/components/OrganizerBilling.tsx', import.meta.url), 'utf8');
  assert.match(billing, /const freeWeekOn = freeWeekCoversHosting\(account\?\.organizer_free_week\);/);
  assert.match(billing, /freeWeekOn \? freeWeekStartConfirm\(table\.name\) : `Start “\$\{table\.name\}” and prepay/);
  assert.match(billing, /freeWeekOn \? FREE_WEEK_START_LABEL : `Start \(\$\{usd\(hourPrice\)\}\)`/);
});

test('the host form uses the free-week wording for every game it creates', () => {
  const lobby = fs.readFileSync(new URL('../src/pages/Lobby.tsx', import.meta.url), 'utf8');
  assert.match(lobby, /organizerBillingApi\.mine\(\)/, 'the form loads the organizer free week');
  for (const kind of ['cash', 'tournament', 'spin']) assert.match(lobby, new RegExp(`freeWeekHostConfirm\\('${kind}'`), `${kind} confirmation`);
  assert.match(lobby, /FREE_WEEK_HOST_NOTE\[hostKind\]/, 'the fee note');
});

test('the free-week host wording is translated', () => {
  const dictionary = JSON.parse(fs.readFileSync(new URL('../src/lib/i18n-dict-clubs.json', import.meta.url), 'utf8'));
  for (const text of [...Object.values(FREE_WEEK_HOST_NOTE), FREE_WEEK_START_LABEL, FREE_WEEK_EDIT_LABEL, FREE_WEEK_RESCHEDULE_LABEL]) {
    assert.equal(Object.keys(dictionary[text] ?? {}).length, 30, text);
  }
});

test('a new organizer sees the free week offer on Overview and can start it there', () => {
  const banner = fs.readFileSync(new URL('../src/components/OrganizerSuperAdminBanner.tsx', import.meta.url), 'utf8');
  assert.match(banner, /import \{ OrganizerFreeWeek \} from '\.\/OrganizerFreeWeek'/);
  assert.match(banner, /organizerBillingApi\.mine\(\)/, 'Overview loads the free week status');
  assert.match(banner, /<OrganizerFreeWeek week=\{freeWeek\}/, 'Overview shows the same offer card as Membership');
  assert.match(banner, /organizerBillingApi\.startFreeWeek\(\)/, 'the offer starts from Overview');
  assert.match(banner, /setReload\(/, 'starting the week refreshes the club status');
  assert.match(banner, /console\.warn\('Cannot load the organizer free week'/, 'a failed status load is logged, not swallowed');
  assert.match(banner, /role="alert"/, 'a failed start is shown to the organizer');
});

test('during the free week the plugin access notice says it is included, not paid', () => {
  const lobby = fs.readFileSync(new URL('../src/pages/Lobby.tsx', import.meta.url), 'utf8');
  const plugins = fs.readFileSync(new URL('../src/components/ManagementPlugins.tsx', import.meta.url), 'utf8');
  assert.match(lobby, /<ManagementAccessNotice [^>]*freeWeekUntil=\{hostFree \? hostFreeWeek\?\.expires_at : null\}/);
  assert.match(plugins, /freeWeekUntil\?: string \| null/);
  assert.match(plugins, /Included in your Organizer free week until \$\{dateLabel\(freeWeekUntil, 'en-GB'\)\}\./);
  assert.match(plugins, /Paid management access active/, 'paying organizers keep the paid wording');
});

test('during the free week the table list quotes no hourly price', () => {
  const billing = fs.readFileSync(new URL('../src/components/OrganizerBilling.tsx', import.meta.url), 'utf8');
  assert.match(billing, /freeWeekOn \? <p aria-label="Cash hourly rate">\{FREE_WEEK_HOURS_NOTE\}<\/p>/);
  assert.match(billing, /freeWeekOn \? freeWeekTableStatus\(table\.session\?\.active \? 'active' : paid \? 'stopped' : 'ready'\)/);
  const texts = [FREE_WEEK_HOURS_NOTE, ...['active', 'stopped', 'ready'].map(freeWeekTableStatus)];
  for (const text of texts) assert.doesNotMatch(text, /\$|USD|charges? Hour|paid/i, text);
  const onboarding = JSON.parse(fs.readFileSync(new URL('../src/lib/i18n-dict-onboarding.json', import.meta.url), 'utf8'));
  for (const text of texts) assert.equal(Object.keys(onboarding[text] ?? {}).length, 30, text);
});
