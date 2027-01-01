// A bust in the rebuy period: GG asks straight away whether to rebuy, showing the chips, the
// big blinds they make, the fee and the rebuys left. The cash Reload dialog was shown instead,
// and on GG events the server refuses its reload, so the player was knocked out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeRebuyOffer, formatReloadPrice, rebuyPromptText } from '../src/lib/tourney-reloads.ts';

const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const base = { chips: 1000, bb: 40, cost: 1000, rebuysUsed: 0, rebuyMax: 2 };

test('the prompt names the chips, their big blinds, the fee and the rebuys left', () => {
  assert.deepEqual(rebuyPromptText(base, 'PLAY', money), {
    startLine: 'Rebuy now and start again with 1,000 chips (25 BB).',
    fee: '1,000 Play Money', chips: '1,000', left: '2 of 2',
  });
});

test('a USD fee uses the money format and unlimited rebuys say so', () => {
  const text = rebuyPromptText({ ...base, cost: 550, rebuyMax: -1, rebuysUsed: 4 }, 'USD', money);
  assert.equal(text.fee, '$5.50');
  assert.equal(text.left, 'Unlimited');
});

test('big blinds keep one decimal when the stack is not a whole number of them', () => {
  assert.match(rebuyPromptText({ ...base, chips: 1500, bb: 400 }, 'PLAY', money).startLine, /\(3\.8 BB\)/);
});

test('no prompt once the rebuys are used up, or when the charged currency is unknown', () => {
  assert.equal(rebuyPromptText({ ...base, rebuysUsed: 2 }, 'PLAY', money), null);
  assert.equal(rebuyPromptText(base, undefined, money), null);
  assert.equal(rebuyPromptText(base, 'play_money', money), null, 'the table wallet kind is not the charged currency');
});

test('the price follows the currency the routes charge, never the table wallet', () => {
  assert.equal(formatReloadPrice(1100, 'PLAY', money), '1,100 Play Money');
  assert.equal(formatReloadPrice(1100, 'PLAY', money, false), '1,100');
  assert.equal(formatReloadPrice(1100, 'USD', money), '$11.00');
  assert.equal(formatReloadPrice(1100, null, money), null);
});

test('the open offer survives a refresh until its deadline, a decline or a rebuy', () => {
  const s = { offerUntil: 5000, stack: 0, declinedUntil: null, now: 1000, rebuyOpen: true };
  assert.equal(activeRebuyOffer(s), 5000);
  assert.equal(activeRebuyOffer({ ...s, now: 5000 }), 0, 'the time ran out');
  assert.equal(activeRebuyOffer({ ...s, declinedUntil: 5000 }), 0, 'declined');
  assert.equal(activeRebuyOffer({ ...s, declinedUntil: 3000 }), 5000, 'an earlier decline does not answer a new offer');
  assert.equal(activeRebuyOffer({ ...s, stack: 1000 }), 0, 'the rebuy landed');
  assert.equal(activeRebuyOffer({ ...s, offerUntil: 0 }), 0, 'no offer');
  assert.equal(activeRebuyOffer({ ...s, rebuyOpen: false }), 0, 'the period closed: the server would refuse the sale');
});

const { PokerTable } = await import('./table.js');
const seated = (id, stack) => ({
  id, nick: `P${id}`, avatar: '', stack, isBot: false, sittingOut: false, disconnected: false,
  inHand: false, folded: false, allIn: false, bet: 0, totalBet: 0, cards: [], acted: true,
  reveal: false, lastAction: null, winAmount: 0, seat: 0, timeBank: 30, joinedAt: Date.now(), handsPlayed: 0, won: 0,
});
const bustTable = (bustedStack = 0) => {
  const t = new PokerTable({
    id: 'rb', name: 'Rebuy', game: 'holdem', sb: 10, bb: 20, seats: 2, min_buyin: 0, max_buyin: 0,
    tournament: { prizePool: 1000, level: 1, blindEvery: 10, rebuy_max: 2 },
  }, { mayRebuy: () => true });
  const busted = seated(1, bustedStack);
  t.seats[0].player = busted;
  t.seats[1].player = seated(2, 2000);
  t.street = 'ended';
  return { t, busted };
};
const mine = (snap, id) => JSON.stringify(snap).includes('"rebuyOfferUntil"') ? findPlayer(snap, id) : null;
function findPlayer(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (node.id === id && 'rebuyOfferUntil' in node) return node;
  for (const v of Object.values(node)) { const hit = findPlayer(v, id); if (hit) return hit; }
  return null;
}

test('a busted player who rebuys from the prompt keeps the seat with the rebuy chips', () => {
  const { t, busted } = bustTable();
  const events = [];
  t.on((e) => events.push(e));
  assert.equal(t.openRebuyWindow(Date.now()), true, 'the bust holds the next deal for the rebuy decision');
  assert.equal(events.find((e) => e.type === 'rebuy_offer')?.playerId, 1);
  assert.equal(t.applyTournamentRebuy(1, 1000).ok, true);
  t.clearRebuyHold(1);
  assert.equal(busted.stack, 1000);
  assert.equal(busted.rebuysUsed, 1);
  assert.equal(t.seats[0].player, busted, 'the player keeps the seat');
  assert.ok(t.nextHandAt <= Date.now() + 1600, 'the next hand deals soon after the rebuy');
});

test('the open offer is in the busted player\'s own state, so a refresh or new tab restores it', () => {
  const { t } = bustTable();
  t.openRebuyWindow(Date.now());
  const own = mine(t.snapshotFor(1), 1);
  assert.ok(own.rebuyOfferUntil > Date.now(), 'the deadline is in the player\'s own snapshot');
  assert.equal(findPlayer(t.snapshotFor(2), 1), null, 'other players do not see it');
  t.clearRebuyHold(1);
  assert.equal(mine(t.snapshotFor(1), 1).rebuyOfferUntil, 0, 'answered or expired: no offer');
});

test('no rebuy offer while chips are already on the way to the seat', () => {
  const { t, busted } = bustTable();
  busted.pendingChips = 1000;
  assert.equal(t.openRebuyWindow(Date.now()), false);
  assert.equal(mine(t.snapshotFor(1), 1).rebuyOfferUntil, 0);
});

test('checkpoint the deadline before showing it and release the last decline immediately', () => {
  const { t, busted } = bustTable();
  let saved;
  t.hooks.saveRebuyWindow = table => { saved = table.seatOf(1).player.rebuyOfferUntil; return true; };
  assert.equal(t.openRebuyWindow(), true);
  assert.equal(saved, busted.rebuyOfferUntil);
  t.declineRebuy(1);
  assert.ok(t.nextHandAt < saved);
  assert.equal(t.openRebuyWindow(), false);
});

test('a failed checkpoint does not publish an offer which recovery could extend', () => {
  const { t, busted } = bustTable();
  t.hooks.saveRebuyWindow = () => false;
  assert.equal(t.openRebuyWindow(), true, 'retry before clearing the seat');
  assert.ok(!busted.rebuyPrompted && !busted.rebuyOfferUntil);
});
