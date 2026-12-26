// The platform was called DanGG before OpenPlayers. Nothing a player sees or downloads may use the old name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSnapshots, nextSnapshotId } from './admin-snapshots.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const sources = fs.readdirSync(src, { recursive: true })
  .filter((file) => /\.(tsx?|json)$/.test(file))
  .map((file) => ({ file, text: fs.readFileSync(path.join(src, file), 'utf8') }));

// The certificate keeps the name it was issued with, and the music keeps its file name.
const ALLOWED = [/DanGG Operator Admin/g, /DanGG-Lobby-Loop/g];

test('no screen text uses the previous platform name', () => {
  const found = sources.filter(({ text }) => /DanGG|\(bld_dangg\)/.test(ALLOWED.reduce((rest, allowed) => rest.replace(allowed, ''), text)));
  assert.deepEqual(found.map(({ file }) => file), []);
});

test('no download is named after the previous platform', () => {
  const pattern = /download\s*=\s*[`'"](dangg|dangro)-/;
  assert.deepEqual(sources.filter(({ text }) => pattern.test(text)).map(({ file }) => file), []);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'server/index.js'), 'utf8'), /filename="(dangg|dangro)-/);
});

test('snapshots saved under the previous name stay listed, in order, beside new ones', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openplayers-snapshots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ids = ['dangg-backup-20261112-071500.db', 'dangg-backup-20261112-071500-2.db', 'openplayers-backup-20261227-080000.db'];
  for (const id of ids) fs.writeFileSync(path.join(dir, id), 'x');
  assert.deepEqual((await listSnapshots(dir)).map(({ id }) => id), [...ids].reverse());
  assert.equal(nextSnapshotId('20261112-071500', ids), 'openplayers-backup-20261112-071500-3.db');
});
