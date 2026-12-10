import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { join } from 'node:path';
import { FULL_CYCLE_FORMAT_KEYS, rotationRows, releasedRotationFormats, botField } from './play-rotation.js';
import { startServer, sleep, openFixtureDb, writeFixture } from './test-helpers.js';

test('16-format cycle alternates every 30 minutes with bound satellites and open late registration', () => {
  const formats = releasedRotationFormats('all');
  assert.equal(formats.length, 16);
  assert.equal(new Set(formats.map((f) => f.key)).size, 16);

  const base = Date.UTC(2026, 11, 10, 0, 0, 0);
  const rows = rotationRows(base, { releasedFormats: 'all' });
  assert.equal(rows.length, 48);
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    assert.equal(Date.parse(r.start_at) % (30 * 60_000), 0);
    if (i > 0) assert.notEqual(r.key, rows[i - 1].key, 'no two consecutive half-hour slots share a format');
    if (r.key !== 'flip') {
      assert.ok(r.late > 0, `${r.key} must allow late registration`);
      assert.ok(r.capacity > botField(r), `${r.key} must leave open seats past bots`);
    }
  }
  const counts = Object.fromEntries(FULL_CYCLE_FORMAT_KEYS.map((k) => [k, 0]));
  for (const r of rows) counts[r.key] += 1;
  for (const k of FULL_CYCLE_FORMAT_KEYS) assert.equal(counts[k], 3, `${k} runs 3 times every UTC day`);
});

test('all-format live server publishes 48 cycling slots, binds future satellites, and lets guests and accounts late-register', { timeout: 120_000 }, async () => {
  const srv = await startServer({ env: { DANGG_PLAY_ROTATION: '1', DANGG_PLAY_ROTATION_FORMATS: 'all', GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  try {
    const waitSlots = async () => {
      for (let i = 0; i < 60; i += 1) {
        const db = openFixtureDb(srv.dataDir);
        try {
          const rows = db.prepare(`SELECT t.*, s.format AS rot_fmt FROM tournaments t
            JOIN play_rotation_slots s ON s.id=t.id
            WHERE t.id NOT LIKE 'play-rotation-cover-%'
            ORDER BY t.start_at`).all();
          if (rows.length >= 48) return rows;
        } finally { db.close(); }
        await sleep(100);
      }
      throw new Error('Timed out waiting for 48 rotation slots');
    };

    const slots = await waitSlots();
    assert.equal(slots.length, 48);

    // Every sat_masters / sat_deepstack inside the horizon (not the last 2 trailing slots) is auto-bound.
    for (let i = 0; i < slots.length - 2; i += 1) {
      const s = slots[i];
      if (s.rot_fmt === 'sat_masters') {
        assert.equal(s.target_tournament_id, slots[i + 2].id);
        assert.equal(slots[i + 2].rot_fmt, 'masters_freezeout');
        assert.equal(s.target_buyin, 500);
      }
      if (s.rot_fmt === 'sat_deepstack') {
        assert.equal(s.target_tournament_id, slots[i + 2].id);
        assert.equal(slots[i + 2].rot_fmt, 'deepstack_nlh');
        assert.equal(s.ticket, 'target_stack:1800');
      }
    }

    // Isolate one representative set of distinct formats and make them due now so bots start them,
    // then verify BOTH a fresh guest and a registered player can late-register while status='running'.
    const sampleKeys = ['nlh_reentry', 'pko_nlh', 'sat_masters', 'plo_pko', 'shortdeck_pko', 'mystery_main', 'sat_deepstack', 'flip'];
    const selected = sampleKeys.map((key) => slots.find((s) => s.rot_fmt === key && Date.parse(s.start_at) > Date.now() + 300_000));
    assert.ok(selected.every(Boolean), 'every sample format exists in future slots');

    const selectedIds = new Set(selected.map((s) => s.id));
    const dueIso = new Date(Date.now() - 2000).toISOString();
    const farIso = new Date(Date.now() + 72 * 3600_000).toISOString();
    writeFixture(srv.dataDir, (db) => {
      db.prepare("UPDATE tournaments SET status='completed', enabled=0 WHERE id LIKE 'play-rotation-cover-%'").run();
      for (const s of slots) {
        if (!selectedIds.has(s.id)) {
          // Keep sat targets' start_at strictly after due satellites while postponing scheduler auto-start.
          for (const tbl of ['tournaments', 'play_rotation_slots']) {
            db.prepare(`UPDATE ${tbl} SET start_at=? WHERE id=?`).run(farIso, s.id);
          }
        }
      }
      for (const s of selected) {
        for (const tbl of ['tournaments', 'play_rotation_slots']) {
          db.prepare(`UPDATE ${tbl} SET start_at=? WHERE id=?`).run(dueIso, s.id);
        }
      }
    });

    // Wait until all selected slots have transitioned to 'running' with their initial bot fields.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const db = openFixtureDb(srv.dataDir);
      let runningCount = 0;
      try {
        for (const s of selected) {
          const row = db.prepare('SELECT status FROM tournaments WHERE id=?').get(s.id);
          if (row?.status === 'running') runningCount += 1;
        }
      } finally { db.close(); }
      if (runningCount === selected.length) break;
      await sleep(100);
    }

    for (const s of selected) {
      // Fresh guest + fresh registered account per format (staying under MAX_CONCURRENT_TOURNAMENT_TABLES=4).
      const guest = (await srv.post('/api/auth/guest', { body: {} })).data;
      const acct = (await srv.post('/api/auth/register', { body: { login: `lr_${s.rot_fmt}`, nick: `LR ${s.rot_fmt}`, password: 'fixture-pass-123' } })).data;
      assert.ok(guest.token && acct.token, `accounts created for ${s.rot_fmt}`);

      const detail = (await srv.get(`/api/tournaments/${s.id}`, { token: guest.token })).data;
      if (s.rot_fmt !== 'flip') {
        assert.equal(detail.lateReg.open, true, `${s.rot_fmt} detail must show lateReg.open=true`);
      }

      for (const entrant of [guest, acct]) {
        const reg = await srv.post(`/api/tournaments/${s.id}/register`, { token: entrant.token });
        assert.equal(reg.status, 200, `${s.rot_fmt} late register failed: ${JSON.stringify(reg.data)}`);
        if (s.rot_fmt !== 'flip') {
          const play = await srv.post(`/api/tournaments/${s.id}/play`, { token: entrant.token });
          assert.equal(play.status, 200, `${s.rot_fmt} play failed: ${JSON.stringify(play.data)}`);
          assert.ok(play.data.tableId, `${s.rot_fmt} late entrant must receive live tableId`);
        }
      }
    }
  } finally {
    await srv.stop();
    fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});

test('live DB cuts over cleanly from flip,pko to all while blocking ruleset edits after booking or start', { timeout: 60_000 }, async () => {
  let srv = await startServer({ env: { DANGG_PLAY_ROTATION: '1', DANGG_PLAY_ROTATION_FORMATS: 'flip,pko', GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const dataDir = srv.dataDir;
  try {
    const waitCount = async () => {
      for (let i = 0; i < 60; i += 1) {
        const db = openFixtureDb(dataDir);
        try {
          const rows = db.prepare(`SELECT t.id, t.ruleset, t.target_tournament_id, s.format AS rot_fmt FROM tournaments t
            JOIN play_rotation_slots s ON s.id=t.id
            WHERE t.id NOT LIKE 'play-rotation-cover-%'
            ORDER BY t.start_at`).all();
          if (rows.length >= 48) return rows;
        } finally { db.close(); }
        await sleep(100);
      }
      throw new Error('Timed out waiting for flip,pko rotation');
    };
    const initial = await waitCount();
    assert.deepEqual([...new Set(initial.map((r) => r.rot_fmt))].sort(), ['flip', 'pko']);

    await srv.stop('SIGTERM');
    srv = await startServer({ dataDir, env: { DANGG_PLAY_ROTATION: '1', DANGG_PLAY_ROTATION_FORMATS: 'all', GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });

    const waitCutover = async () => {
      for (let i = 0; i < 60; i += 1) {
        const db = openFixtureDb(dataDir);
        try {
          const rows = db.prepare(`SELECT t.id, t.ruleset, t.status, t.target_tournament_id, s.format AS rot_fmt FROM tournaments t
            JOIN play_rotation_slots s ON s.id=t.id
            WHERE t.id NOT LIKE 'play-rotation-cover-%' AND t.status='registering'
            ORDER BY t.start_at`).all();
          if (new Set(rows.map((r) => r.rot_fmt)).size === 16) return rows;
        } finally { db.close(); }
        await sleep(100);
      }
      throw new Error('Timed out waiting for flip,pko -> all cutover');
    };
    const cutover = await waitCutover();
    assert.equal(new Set(cutover.map((r) => r.rot_fmt)).size, 16);
    const satIdx = cutover.findIndex((r) => r.rot_fmt === 'sat_masters');
    assert.ok(satIdx >= 0 && satIdx + 2 < cutover.length);
    assert.equal(cutover[satIdx].target_tournament_id, cutover[satIdx + 2].id);

    // Still forbid mutating ruleset once a Flip/Target slot has left registering (or has entrants)
    const db = openFixtureDb(dataDir);
    try {
      const flipRow = cutover.find((r) => r.rot_fmt === 'flip');
      assert.ok(flipRow);
      db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(flipRow.id);
      assert.throws(
        () => db.prepare("UPDATE tournaments SET ruleset='' WHERE id=?").run(flipRow.id),
        /Format event identity is immutable/
      );
    } finally { db.close(); }
  } finally {
    await srv.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
