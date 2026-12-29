import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { feeCreditDebit } from '../src/lib/feeCreditDebit.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const organizer = read('../src/components/OrganizerStartChecklist.tsx');
const lobby = read('../src/pages/Lobby.tsx');
const creator = read('../src/components/CreatorStudioOverview.tsx');
const submission = read('../src/components/ContributorWorkspace.tsx');
const organizerCss = read('../src/organizer-workspace.css');
const contributorCss = read('../src/contributor.css');
const server = read('./index.js');

test('organizer start checklist covers the role journey with live balances and next action', () => {
  for (const text of ['Activate membership', 'Set up your club', 'Understand all three balances', 'Prepare a hosting budget', 'Create a free test or paid game', 'Invite and fund players', 'Monitor, pause or renew', 'Next action:']) assert.match(organizer, new RegExp(text));
  assert.match(organizer, /organizerBillingApi\.config\(\)/);
  assert.match(organizer, /account\?\.cash_usage\.next_hour_cents/);
  assert.match(organizer, /Organizer Cash Chips/);
  assert.match(organizer, /Play Money/);
  assert.match(organizerCss, /focus-visible/);
  assert.match(organizerCss, /@media\(max-width:620px\)/);
});

test('hosting confirmation separates free tests from paid hosting and discloses current authoritative costs', () => {
  assert.match(lobby, /Choose before creating/);
  assert.match(lobby, /Free Play Money test/);
  assert.match(lobby, /Paid Organizer hosting/);
  assert.match(lobby, /Available fee credits/);
  assert.match(lobby, /Service-credit balance debit now/);
  assert.match(lobby, /cash_usage\.next_hour_cents/);
  assert.match(lobby, /hostBillingState === 'loading'/);
  assert.match(lobby, /Current service pricing and account balances could not be loaded/);
  assert.doesNotMatch(lobby, /Active hours cost \$5 down to \$1/);
  assert.match(lobby, /Pausing stops future renewals but does not refund/);
  assert.match(lobby, /\?observe=1/);
  assert.match(lobby, /Resolve funded seats/);
  assert.match(server, /if \(live\.table\.handInProgress\(\)\) return json/);
  assert.match(server, /otherHumans\.length/);
  assert.match(server, /live\.table\.tournament \|\| live\.table\.spin/);
});

test('fee-credit quote matches server debit ordering for setup then the next hour', () => {
  const setup = feeCreditDebit(1000, 1200);
  assert.deepEqual(setup, { grossCents: 1000, feeCreditCoveredCents: 1000, serviceDebitCents: 0, remainingFeeCreditCents: 200 });
  const nextHour = feeCreditDebit(500, setup.remainingFeeCreditCents);
  assert.deepEqual(nextHour, { grossCents: 500, feeCreditCoveredCents: 200, serviceDebitCents: 300, remainingFeeCreditCents: 0 });
  assert.match(organizer, /fee credits available to cover eligible service fees first/);
  assert.match(organizer, /feeCreditCoverage/);
});

test('creator journey exposes authoritative state, ownership, recovery and discoverable submission', () => {
  for (const text of ['Prerequisites & local test', 'Pull request & CI', 'Membership & publisher approval', 'Release registration', 'Free marketplace listing', 'Optional paid offer', 'Authoritative status', 'Failure recovery', 'Submit a plugin']) assert.match(creator, new RegExp(text.replace(/[&]/g, '&')));
  assert.match(creator, /row\.proof\.merged/);
  assert.match(creator, /row\.installed/);
  assert.match(creator, /Promise\.allSettled/);
  assert.match(creator, /Submission status unavailable/);
  assert.match(creator, /Membership status unavailable/);
  assert.match(creator, /Listing status unavailable/);
  assert.match(submission, /Canonical setup from the repository root/);
  assert.match(submission, /historical; may now be stale/);
  assert.match(submission, /Authoritative platform state/);
  assert.match(contributorCss, /@media\(max-width:650px\)/);
});

test('all three creation dialogs share the quoted setup debit', () => {
  assert.equal(lobby.match(/\$\{setupConfirmation\}/g)?.length, 3);
  assert.doesNotMatch(lobby, /and debit .*setup credits/);
});

test('only free cash tables can display or invoke guided seat cleanup', () => {
  assert.match(lobby, /play_money === 1 && table\.chip_economy === 0/);
  assert.match(lobby, /if \(!canCleanTest\(table\)\) return/);
  assert.match(lobby, /canCleanTest\(t\) \?/);
});

test('creator journey uses one submission and its publisher-specific offer', () => {
  assert.doesNotMatch(creator, /rows\.some\(/);
  assert.match(creator, /offer\.publisher_id === selected\.publisher_id/);
  assert.match(creator, /offer\.product_id === `contrib-\$\{selected\.plugin_id\}`/);
});

test('free-week hosting hides paid estimates until the waiver expires', () => {
  assert.match(lobby, /hostFreeWeek = hostBillingAccount\?\.organizer_free_week/);
  assert.match(lobby, /!hostPlayMoney && !hostFree && \(hostBillingState/);
  assert.match(organizer, /useFreeWeekCovers\(account\?\.organizer_free_week\)/);
  assert.match(organizer, /Free week covers setup and active hours/);
});
