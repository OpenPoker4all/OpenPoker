// The public pages show how many people are online only when the number is worth showing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MIN_ONLINE_SHOWN, shownOnline } from '../src/lib/onlineCount.ts';

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const PUBLIC_PAGES = ['components/mobile/MobileTopBar.tsx', 'components/TitleBar.tsx', 'components/home/HomeFeed.tsx'];

test('the count is hidden while fewer than 50 people are online', () => {
  assert.equal(MIN_ONLINE_SHOWN, 50);
  for (const online of [0, 1, 2, 49, 49.9]) assert.equal(shownOnline(online), null, `${online} online`);
});

test('the count is the real number from 50 people up', () => {
  assert.equal(shownOnline(50), 50);
  assert.equal(shownOnline(1234), 1234);
  assert.equal(shownOnline('75'), 75);
  assert.equal(shownOnline(50.9), 50);
});

test('a missing or broken count is hidden', () => {
  for (const online of [undefined, null, '', 'many', NaN, Infinity, -5]) assert.equal(shownOnline(online), null, String(online));
});

test('every public page that shows the count goes through the rule', () => {
  for (const path of PUBLIC_PAGES) {
    const page = source(path);
    assert.match(page, /shownOnline\(/, `${path} must use shownOnline`);
    assert.doesNotMatch(page, /\bonline\.toLocaleString\(/, `${path} must not print the raw count`);
  }
});

test('Admin keeps the real number', () => {
  assert.doesNotMatch(source('pages/Admin.tsx'), /shownOnline\(/);
});
