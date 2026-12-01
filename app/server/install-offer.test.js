// Login "Get the app" button: what it promises per phone, and that it hides inside the installed app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appOfferCaption } from '../src/lib/install.ts';

test('the caption names the phone the player is on', () => {
  assert.equal(appOfferCaption('ios', false), 'Add OpenPlayers to your iPhone Home Screen');
  assert.equal(appOfferCaption('android', false), 'Install OpenPlayers on your Android phone');
  assert.equal(appOfferCaption('other', false), 'For iPhone and Android');
});

test('no offer inside the installed app', () => {
  assert.equal(appOfferCaption('ios', true), null);
  assert.equal(appOfferCaption('android', true), null);
});
