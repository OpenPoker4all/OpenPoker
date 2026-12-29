// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FREE_WEEK_ACCESS_NOTE, FREE_WEEK_CLAIM_CONFIRM, FREE_WEEK_EDIT_CONFIRM, FREE_WEEK_EDIT_LABEL, FREE_WEEK_EDIT_NOTE, FREE_WEEK_EDIT_SAVE_LABEL,
  FREE_WEEK_HOST_CONFIRM, FREE_WEEK_HOST_NOTE, FREE_WEEK_HOURS_AFTER, FREE_WEEK_HOURS_NOTE, FREE_WEEK_RESCHEDULE_AT_CONFIRM, FREE_WEEK_RESCHEDULE_CONFIRM,
  FEE_DECLINED, FREE_WEEK_ENDED_CODE, FREE_WEEK_RESCHEDULE_LABEL, FREE_WEEK_START_CONFIRM, FREE_WEEK_START_LABEL, FREE_WEEK_STARTED_EVENT, confirmFreeOrPaid, freeWeekAccessNote,
  freeWeekClaimConfirm, freeWeekCoversHosting, freeWeekEditConfirm, freeWeekHostConfirm, freeWeekRescheduleConfirm, freeWeekStartConfirm,
  askFeeQuestion, freeWeekTableStatus, freeWeekTimeLeft, paidQuestionOf, sendWithFeeConsent,
} from '../src/lib/hostFreeWeek.ts';
import { newestRequest } from '../src/lib/newestRequest.ts';
import { lookupTranslation } from '../src/lib/i18nTemplate.ts';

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
  assert.equal(freeWeekStartConfirm('Friday Game'), `Start “Friday Game”? Table hours are free during your Organizer free week. ${FREE_WEEK_HOURS_AFTER}`);
});

test('editing and rescheduling during the free week quote no fee', () => {
  for (const text of [FREE_WEEK_EDIT_LABEL, FREE_WEEK_RESCHEDULE_LABEL, freeWeekEditConfirm('Friday Game', 'home-2-abc'), freeWeekRescheduleConfirm('Friday Game'), freeWeekRescheduleConfirm('Friday Game', '20 Dec, 21:00')]) {
    assert.doesNotMatch(text, /\$|USD|credits/, text);
  }
  assert.match(freeWeekEditConfirm('Friday Game', 'home-2-abc'), /“Friday Game”.*free during your Organizer free week.*home-2-abc.*NEW immutable Table ID/);
  assert.equal(freeWeekRescheduleConfirm('Friday Game', '20 Dec, 21:00'), 'Reschedule “Friday Game” to 20 Dec, 21:00? It is free during your Organizer free week.');
  const billing = fs.readFileSync(new URL('../src/components/OrganizerBilling.tsx', import.meta.url), 'utf8');
  assert.match(billing, /freeWeekOn \? FREE_WEEK_EDIT_LABEL : 'Edit table \(\$2 · New ID\)'/);
  assert.match(billing, /freeOrPaid\(freeWeekEditConfirm\(table\.name, table\.id, t\), `Edit “\$\{table\.name\}” for \$2\.00/);
  assert.match(billing, /freeOrPaid\(freeWeekRescheduleConfirm\(table\.name, undefined, t\), `Reschedule “/);
  assert.match(billing, /freeOrPaid\(freeWeekRescheduleConfirm\(tournament\.name, when\(startAt\), t\), `Confirm /);
  assert.equal(billing.match(/freeWeekOn \? FREE_WEEK_RESCHEDULE_LABEL/g)?.length, 2, 'both Reschedule buttons');
});

test('starting a cash table during the free week shows no hourly price', () => {
  const billing = fs.readFileSync(new URL('../src/components/OrganizerBilling.tsx', import.meta.url), 'utf8');
  assert.match(billing, /const freeWeekOn = useFreeWeekCovers\(account\?\.organizer_free_week\);/);
  assert.match(billing, /freeOrPaid\(freeWeekStartConfirm\(table\.name, t\), startFee\)/);
  assert.match(billing, /const startFee = `Start “\$\{table\.name\}” and prepay \$\{usd\(hourPrice\)\} for the next hour\?`;/);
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
  assert.match(plugins, /freeWeekUntil \? freeWeekAccessNote\(dateLabel\(freeWeekUntil\), t\)/, 'translated first, then the date in the player\'s locale');
  assert.doesNotMatch(plugins, /dateLabel\(freeWeekUntil, 'en-GB'\)/);
  assert.equal(freeWeekAccessNote('26 Dec 2026'), 'Included in your Organizer free week until 26 Dec 2026.');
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

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
// The club dictionary is at its size cap; these entries live beside the other free-week texts.
const freeWeekTexts = () => JSON.parse(read('../src/lib/i18n-dict-onboarding.json'));

test('the time left in the free week is known, and none once it has ended', () => {
  assert.equal(freeWeekTimeLeft(week(), NOW), Date.parse('2026-12-26T12:00:00Z') - NOW);
  assert.equal(freeWeekTimeLeft(week(), Date.parse('2026-12-26T12:00:00Z')), null);
  assert.equal(freeWeekTimeLeft(week({ active: false }), NOW), null);
  assert.equal(freeWeekTimeLeft(week({ expires_at: 'soon' }), NOW), null);
  assert.equal(freeWeekTimeLeft(null, NOW), null);
});

test('an open page stops promising free actions when the week ends', () => {
  const hook = read('../src/lib/useFreeWeekCovers.ts');
  assert.match(hook, /window\.setTimeout\(/, 'the component renders again at expiry');
  assert.match(hook, /window\.clearTimeout\(/);
  assert.match(hook, /freeWeekTimeLeft\(week\)/);
  assert.match(hook, /if \(left === null\) \{\n(\s+\/\/.*\n)?\s+if \(covers\) setChecks\(/, 'a week that ended between the render and its effect is cleared at once');
  assert.match(hook, /\}, \[week, checks, covers\]\);\n\s+return covers;/);
  assert.match(read('../src/components/OrganizerFreeWeek.tsx'), /useFreeWeekCovers\(week\)/, 'the offer card');
  assert.match(read('../src/components/OrganizerBilling.tsx'), /const freeWeekOn = useFreeWeekCovers\(account\?\.organizer_free_week\);/, 'the table list');
  assert.match(read('../src/pages/Lobby.tsx'), /const hostFree = useFreeWeekCovers\(hostFreeWeek\);/, 'the host form');
});

test('a free question is followed by the paid one when the week ended while it was open', () => {
  const END = Date.parse('2026-12-26T12:00:00Z');
  const asked = [];
  const ask = (answer) => (question) => { asked.push(question); return answer; };
  assert.equal(confirmFreeOrPaid(week(), 'free?', 'pay $1?', ask(true), () => NOW), 'free');
  assert.deepEqual(asked.splice(0), ['free?'], 'during the week only the free question');
  assert.equal(confirmFreeOrPaid(week(), 'free?', 'pay $1?', ask(true), () => END + 1), 'paid');
  assert.deepEqual(asked.splice(0), ['pay $1?'], 'after the week only the paid question');
  assert.equal(confirmFreeOrPaid(week(), 'free?', 'pay $1?', ask(false), () => NOW), null);
  assert.deepEqual(asked.splice(0), ['free?'], 'a refusal is final');
  const clock = [NOW, END + 1];
  assert.equal(confirmFreeOrPaid(week(), 'free?', 'pay $1?', ask(true), () => clock.shift()), 'paid');
  assert.deepEqual(asked.splice(0), ['free?', 'pay $1?'], 'the price is confirmed before a charged action is sent');
  const late = [NOW, END + 1];
  let answers = [true, false];
  assert.equal(confirmFreeOrPaid(week(), 'free?', 'pay $1?', (question) => { asked.push(question); return answers.shift(); }, () => late.shift()), null, 'declining the price cancels');
  assert.equal(confirmFreeOrPaid(null, 'free?', 'pay $1?', ask(true), () => NOW), 'paid');
  assert.equal(asked.at(-1), 'pay $1?', 'no free week, paid question');
});

test('an action confirmed as free is sent as free-only, and the fee is confirmed if billing refuses it', async () => {
  const refusal = () => Object.assign(new Error('The free week has ended.'), { status: 409, code: FREE_WEEK_ENDED_CODE });
  const asked = [];
  const ask = (answer) => (question) => { asked.push(question); return answer; };
  const sender = (failFreeOnly) => { const sent = []; return { sent, send: async (freeWeekOnly) => { sent.push(freeWeekOnly); if (freeWeekOnly && failFreeOnly) throw failFreeOnly(); return 'done'; } }; };

  const paid = sender();
  assert.equal(await sendWithFeeConsent('paid', 'pay $1?', paid.send, ask(true)), 'done');
  assert.deepEqual([paid.sent, asked], [[false], []], 'a confirmed fee is sent once, with no further question');

  const free = sender();
  assert.equal(await sendWithFeeConsent('free', 'pay $1?', free.send, ask(true)), 'done');
  assert.deepEqual([free.sent, asked], [[true], []], 'a free confirmation tells billing it must stay free');

  const ended = sender(refusal);
  assert.equal(await sendWithFeeConsent('free', 'pay $1?', ended.send, ask(true)), 'done');
  assert.deepEqual([ended.sent, asked.splice(0)], [[true, false], ['pay $1?']], 'refused as no longer free: the fee is confirmed, then it is sent again');

  const declined = sender(refusal);
  assert.equal(await sendWithFeeConsent('free', 'pay $1?', declined.send, ask(false)), FEE_DECLINED);
  assert.deepEqual([declined.sent, asked.splice(0)], [[true], ['pay $1?']], 'declining the fee sends nothing more');

  const broken = sender(() => Object.assign(new Error('Insufficient service credits.'), { status: 402, code: 'insufficient_credit' }));
  await assert.rejects(sendWithFeeConsent('free', 'pay $1?', broken.send, ask(true)), /Insufficient service credits/);
  assert.deepEqual([broken.sent, asked], [[true], []], 'any other failure is reported as it is');
});

test('every hosting action rechecks the free week when it runs', () => {
  const lobby = read('../src/pages/Lobby.tsx');
  for (const kind of ['cash', 'tournament', 'spin']) assert.ok(lobby.includes(`confirmFreeOrPaid(hostFreeWeek, freeWeekHostConfirm('${kind}', `), `${kind} confirmation`);
  assert.equal(lobby.match(/, t\), paidQuestion\) : 'paid';/g)?.length, 3, 'each question is translated and followed by its paid wording');
  assert.doesNotMatch(lobby, /window\.confirm\(hostFree \?/);
  const billing = read('../src/components/OrganizerBilling.tsx');
  assert.match(billing, /const freeOrPaid = \(free: string, paid: string\) => \(\{ free, paid \}\);/);
  assert.match(billing, /askFeeQuestion\(confirmation, account\?\.organizer_free_week\)/);
  assert.doesNotMatch(billing, /freeWeekOn \? freeWeek\w+Confirm\(/, 'no confirmation is chosen from the rendered value');
});

test('billing is told which actions were confirmed as free, on every route that can charge', () => {
  const lobby = read('../src/pages/Lobby.tsx');
  assert.equal(lobby.match(/await sendWithFeeConsent\(consent, paidQuestion, \(freeWeekOnly\) => api\.host(Table|Tournament)\(/g)?.length, 3, 'table, tournament and Spin & Go setup');
  assert.equal(lobby.match(/=== FEE_DECLINED\) return;/g)?.length, 3);
  assert.equal(lobby.match(/idempotencyKey: replay\.key, \.\.\.freeOnly\(freeWeekOnly\) \}\)\);/g)?.length, 3);
  const billing = read('../src/components/OrganizerBilling.tsx');
  assert.match(billing, /sendWithFeeConsent\(consent, paidQuestionOf\(confirmation\), \(freeWeekOnly\) => action\(key, freeWeekOnly\)\)/);
  assert.match(billing, /organizerBillingApi\.startCash\(table\.id, key, freeWeekOnly\)/);
  assert.match(billing, /\}, freeWeekOnly\), 'Table edited/, 'table edit');
  assert.equal(billing.match(/organizerBillingApi\.reschedule\('(spin|tournament)', \w+\.id, startAt, key, freeWeekOnly\)/g)?.length, 2);
  const client = read('../src/lib/organizer-billing-api.ts');
  assert.match(client, /code: data\.code/, 'the refusal code reaches the page');
  assert.equal(client.match(/\.\.\.freeOnly\(freeWeekOnly\)/g)?.length, 3, 'start, edit and reschedule');
  assert.match(read('../src/lib/api.ts'), /\(err as any\)\.code = data\?\.code;/);
  const routes = read('./organizer-billing-routes.js');
  assert.equal(routes.match(/freeWeekOnly: b\.freeWeekOnly === true/g)?.length, 3, 'start, edit and reschedule');
  const server = read('./index.js');
  assert.equal(server.match(/freeWeekOnly: b\.freeWeekOnly === true/g)?.length, 3, 'cash, Spin & Go and tournament setup');
  assert.equal(server.match(/const setupPayload = JSON\.stringify\(\{ \.\.\.b, freeWeekOnly: undefined \}\);/g)?.length, 2, 'the flag is not part of what a retry must repeat');
});

test('the table edit form quotes no fee during the free week', () => {
  for (const text of [FREE_WEEK_EDIT_NOTE, FREE_WEEK_EDIT_SAVE_LABEL]) assert.doesNotMatch(text, /\$|USD|credits|charges/, text);
  assert.match(FREE_WEEK_EDIT_NOTE, /new immutable Table ID/, 'the Table ID warning stays');
  const billing = read('../src/components/OrganizerBilling.tsx');
  assert.match(billing, /freeWeekOn \? FREE_WEEK_EDIT_NOTE : <>Editing settings charges <strong>\$2\.00<\/strong>/);
  assert.match(billing, /freeWeekOn \? FREE_WEEK_EDIT_SAVE_LABEL : <>Save &amp; mint new Table ID \(\$2\.00\)<\/>/);
  const dictionary = freeWeekTexts();
  for (const text of [FREE_WEEK_EDIT_NOTE, FREE_WEEK_EDIT_SAVE_LABEL]) assert.equal(Object.keys(dictionary[text] ?? {}).length, 30, text);
});

test('the free-week questions and the access notice are shown in the player\'s language', () => {
  const dictionary = freeWeekTexts();
  const templates = [...Object.values(FREE_WEEK_HOST_CONFIRM), FREE_WEEK_START_CONFIRM, FREE_WEEK_EDIT_CONFIRM, FREE_WEEK_RESCHEDULE_CONFIRM, FREE_WEEK_RESCHEDULE_AT_CONFIRM, FREE_WEEK_CLAIM_CONFIRM, FREE_WEEK_ACCESS_NOTE];
  assert.equal(new Set(templates).size, 9);
  for (const template of templates) {
    const entry = dictionary[template] ?? {};
    assert.equal(Object.keys(entry).length, 30, template);
    assert.equal(entry.en, template);
    const slots = template.match(/\{\w+\}/g) ?? [];
    for (const [lang, text] of Object.entries(entry)) {
      assert.deepEqual((text.match(/\{\w+\}/g) ?? []).sort(), [...slots].sort(), `${lang} keeps the placeholders of: ${template}`);
      assert.doesNotMatch(text, /\$|USD/, `${lang}: ${template}`);
    }
  }
  const german = (text) => lookupTranslation(dictionary, text, 'de') ?? text;
  const asked = freeWeekHostConfirm('cash', 'Friday Game', german);
  assert.equal(asked, `${dictionary[FREE_WEEK_HOST_CONFIRM.cash].de.replace('{name}', 'Friday Game')} ${dictionary[FREE_WEEK_HOURS_AFTER].de}`);
  assert.notEqual(asked, freeWeekHostConfirm('cash', 'Friday Game'));
  assert.match(freeWeekEditConfirm('Friday Game', 'home-2-abc', german), /Friday Game.*home-2-abc|home-2-abc.*Friday Game/);
  assert.equal(freeWeekRescheduleConfirm('Friday Game', '20.12., 21:00', german), dictionary[FREE_WEEK_RESCHEDULE_AT_CONFIRM].de.replace('{name}', 'Friday Game').replace('{when}', '20.12., 21:00'));
  assert.equal(freeWeekStartConfirm('Friday Game', german), `${dictionary[FREE_WEEK_START_CONFIRM].de.replace('{name}', 'Friday Game')} ${dictionary[FREE_WEEK_HOURS_AFTER].de}`);
  assert.equal(freeWeekAccessNote('26.12.2026', german), dictionary[FREE_WEEK_ACCESS_NOTE].de.replace('{date}', '26.12.2026'));
  assert.equal(freeWeekClaimConfirm(7), 'Start your free week now? It lasts 7 days and costs nothing.');
  assert.equal(freeWeekClaimConfirm(7, german), dictionary[FREE_WEEK_CLAIM_CONFIRM].de.replace('{n}', '7'));
  // A table name is text: it is never read as a template or a replacement pattern.
  assert.equal(freeWeekHostConfirm('cash', '{name} $& {id}'), `Create table “{name} $& {id}”? It is free during your Organizer free week. ${FREE_WEEK_HOURS_AFTER}`);
  for (const [file, call] of [['../src/components/OrganizerBilling.tsx', /freeWeekClaimConfirm\(account\.organizer_free_week\?\.days \?\? 7, t\)/], ['../src/components/OrganizerSuperAdminBanner.tsx', /freeWeekClaimConfirm\(freeWeek\.days, t\)/]]) {
    assert.match(read(file), /const \{ t(?:, lang)? \} = useI18n\(\);/, file);
    assert.match(read(file), call, file);
  }
  assert.match(read('../src/pages/Lobby.tsx'), /const \{ t \} = useI18n\(\);/);
});

// A table made or started free keeps running after the week, and then each hour is charged without
// another question. The free confirmation is the one moment the organizer is asked, so it says so.
test('a free cash table\'s confirmations say its hours are charged once the week ends', () => {
  assert.match(FREE_WEEK_HOURS_AFTER, /^After the free week ends, each hour a table runs is charged upfront, automatically, from your service credits\.$/);
  assert.ok(freeWeekHostConfirm('cash', 'Friday Game').endsWith(` ${FREE_WEEK_HOURS_AFTER}`), 'creating a cash table');
  assert.ok(freeWeekStartConfirm('Friday Game').endsWith(` ${FREE_WEEK_HOURS_AFTER}`), 'starting a cash table');
  for (const kind of ['tournament', 'spin']) {
    assert.doesNotMatch(freeWeekHostConfirm(kind, 'Friday Game'), /each hour/, `${kind}: no table hours to charge`);
  }
  // A table called after the sentence's own words is still only a name.
  assert.equal(freeWeekStartConfirm('{name}').split('{name}').length, 2);

  const translations = freeWeekTexts()[FREE_WEEK_HOURS_AFTER] ?? {};
  assert.equal(Object.keys(translations).length, 30);
  assert.equal(translations.en, FREE_WEEK_HOURS_AFTER);
  for (const [language, text] of Object.entries(translations)) {
    assert.ok(text.trim().length > 20, language);
    if (language !== 'en') assert.notEqual(text, FREE_WEEK_HOURS_AFTER, `${language} is translated`);
    assert.doesNotMatch(text, /\{|\}/, `${language} has no placeholder`);
  }
});

test('starting the free week refreshes the membership status shown beside it', () => {
  assert.equal(FREE_WEEK_STARTED_EVENT, 'organizer-free-week-started');
  for (const file of ['../src/components/OrganizerSuperAdminBanner.tsx', '../src/components/OrganizerBilling.tsx']) {
    assert.match(read(file), /window\.dispatchEvent\(new Event\(FREE_WEEK_STARTED_EVENT\)\)/, file);
  }
  for (const [file, what] of [['../src/components/ClubLibrary.tsx', 'Club services'], ['../src/components/OrganizerBilling.tsx', 'the hidden Management panel']]) {
    assert.match(read(file), /window\.addEventListener\(FREE_WEEK_STARTED_EVENT,/, `${what} listens`);
    assert.match(read(file), /window\.removeEventListener\(FREE_WEEK_STARTED_EVENT,/, what);
  }
  assert.doesNotMatch(read('../src/components/OrganizerSuperAdminBanner.tsx'), /new Event\('membership-paid'\)/, 'a free week is not a purchase: no welcome gift');
});

test('a resume inside a paid hour is asked as free whatever the week says, and can fall back to the hour price', () => {
  const asked = [];
  const yes = (question) => { asked.push(question); return true; };
  const resume = { noFee: 'Resume free?', paid: 'Prepay the next hour?' };
  assert.equal(askFeeQuestion(resume, null, yes), 'free', 'no free week is needed: the hour is already paid');
  assert.equal(askFeeQuestion(resume, week(), yes), 'free');
  assert.deepEqual(asked, ['Resume free?', 'Resume free?']);
  assert.equal(askFeeQuestion(resume, null, () => false), null);
  assert.equal(paidQuestionOf(resume), 'Prepay the next hour?');
  assert.equal(askFeeQuestion('Stop the table?', week(), yes), 'paid', 'a plain question is sent as it always was');
  assert.equal(askFeeQuestion('Stop the table?', week(), () => false), null);
  assert.equal(paidQuestionOf('Stop the table?'), 'Stop the table?');
  assert.equal(askFeeQuestion({ free: 'Free?', paid: 'Paid?' }, week(), yes, () => NOW), 'free');
  assert.equal(askFeeQuestion({ free: 'Free?', paid: 'Paid?' }, null, yes, () => NOW), 'paid');
  assert.equal(asked.at(-1), 'Paid?');
  const billing = read('../src/components/OrganizerBilling.tsx');
  assert.match(billing, /const consent = askFeeQuestion\(confirmation, account\?\.organizer_free_week\);/);
  assert.match(billing, /sendWithFeeConsent\(consent, paidQuestionOf\(confirmation\), \(freeWeekOnly\) => action\(key, freeWeekOnly\)\)/);
  assert.match(billing, /paid \? noFee\(`Resume “\$\{table\.name\}” free within the paid period ending \$\{when\(table\.session\?\.paid_until\)\}\?`, startFee\) : freeOrPaid\(freeWeekStartConfirm\(table\.name, t\), startFee\)/);
});

test('a slow account load cannot replace a newer one', () => {
  const begin = newestRequest();
  const first = begin();
  assert.equal(first(), true);
  const second = begin();
  assert.equal(first(), false, 'the older load is no longer the newest');
  assert.equal(second(), true);
  newestRequest()();
  assert.equal(second(), true, 'each panel counts its own loads');
  const billing = read('../src/components/OrganizerBilling.tsx');
  const load = billing.slice(billing.indexOf('const load = useCallback'), billing.indexOf('useEffect(() => { void load(); }, [load, view]);'));
  assert.match(load, /const newest = beginLoad\(\);/);
  assert.match(load, /if \(!newest\(\)\) return;\s+setConfig\(nextConfig\);/);
  assert.match(load, /if \(newest\(\)\) setAccount\(nextAccount\);/);
  assert.match(load, /catch \(failure\) \{ if \(newest\(\)\) setError\(errorText\(failure\)\); \}/);
  assert.match(load, /finally \{ if \(newest\(\)\) setLoading\(false\); \}/);
});
