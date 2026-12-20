import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { join } from 'node:path';
import { FULL_CYCLE_FORMAT_KEYS, rotationRows, releasedRotationFormats, botField, createPlayRotation } from './play-rotation.js';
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
    assert.ok(slots.length >= 48 && slots.length <= 50, `expected 48-50 slots with dependent trailing targets, got ${slots.length}`);

    // Every sat_masters / sat_deepstack in the published schedule (including slots 46-47) is bound at publication.
    const byId = new Map(slots.map((row) => [row.id, row]));
    for (const s of slots) {
      const slotNum = Number(s.id.slice('play-rotation-'.length));
      const targetRow = byId.get(`play-rotation-${slotNum + 2}`);
      if (s.rot_fmt === 'sat_masters') {
        assert.ok(targetRow, `${s.id} must have its target published`);
        assert.equal(s.target_tournament_id, targetRow.id);
        assert.equal(targetRow.rot_fmt, 'masters_freezeout');
        assert.equal(s.target_buyin, 500);
      }
      if (s.rot_fmt === 'sat_deepstack') {
        assert.ok(targetRow, `${s.id} must have its target published`);
        assert.equal(s.target_tournament_id, targetRow.id);
        assert.equal(targetRow.rot_fmt, 'deepstack_nlh');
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

test('trailing satellite at end of 48-slot horizon publishes its dependent target atomically and stays bound after booking', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY);
    CREATE TABLE tourney_regs(tournament_id TEXT, user_id INTEGER, PRIMARY KEY(tournament_id, user_id));
    CREATE TABLE tournaments(
      id TEXT PRIMARY KEY, name TEXT, game TEXT, format TEXT, mode TEXT, ruleset TEXT, ticket TEXT,
      start_at TEXT, late_reg INTEGER, max_players INTEGER, starting_stack INTEGER, blind_speed INTEGER,
      buyin INTEGER, fee INTEGER, gtd INTEGER, play_money INTEGER, enabled INTEGER, status TEXT DEFAULT 'registering',
      bounty INTEGER DEFAULT 0, bounty_variant TEXT DEFAULT '', payout_curve TEXT DEFAULT '', structure_type TEXT DEFAULT '',
      reentry_max INTEGER DEFAULT 0, rebuy_max INTEGER DEFAULT 0, rebuy_until_level INTEGER DEFAULT 0,
      rebuy_cost INTEGER DEFAULT 0, rebuy_chips INTEGER DEFAULT 0, addon_cost INTEGER DEFAULT 0, addon_fee INTEGER DEFAULT 0,
      addon_chips INTEGER DEFAULT 0, n_stacks INTEGER DEFAULT 1, hand_for_hand INTEGER DEFAULT 0,
      featured_final_table INTEGER DEFAULT 0, fft_hands_per_level INTEGER DEFAULT 10, late_reg_itm_close INTEGER DEFAULT 0,
      bubble_protection INTEGER DEFAULT 0, early_bird_pct INTEGER DEFAULT 0, target_buyin INTEGER DEFAULT 0,
      satellite_auto_end INTEGER DEFAULT 0, time_limit_min INTEGER DEFAULT 0, survival_top_n INTEGER DEFAULT 0,
      seats_per_table INTEGER DEFAULT 0, final_table_seats INTEGER DEFAULT 0, brand_series TEXT DEFAULT '',
      target_tournament_id TEXT
    );
  `);
  db.exec(`CREATE TABLE transactions(tournament_id,kind); CREATE TABLE audit_log(action,detail);`);
  // Choose a slot boundary where index 47 (first + 47) is sat_masters (slot % 16 === 2 -> first % 16 === 3).
  const HALF = 30 * 60_000;
  const now = (100 * 16 + 3) * HALF;
  const rotation = createPlayRotation(db, { releasedFormats: 'all', createBot: () => 1, registerBot: () => {} });
  rotation.publish(now);

  const satSlot = 100 * 16 + 3 + 47;
  const targetSlot = satSlot + 2;
  const sat = db.prepare('SELECT id, target_tournament_id, target_buyin FROM tournaments WHERE id=?').get(`play-rotation-${satSlot}`);
  const target = db.prepare('SELECT id, name FROM tournaments WHERE id=?').get(`play-rotation-${targetSlot}`);
  assert.ok(sat && target, 'trailing sat_masters and its dependent +2 masters_freezeout target are both published immediately');
  assert.equal(sat.target_tournament_id, target.id);
  assert.equal(sat.target_buyin, 500);

  // Simulate player booking before advancing horizon by 1h: binding must remain intact.
  db.prepare('INSERT INTO tourney_regs VALUES(?, 42)').run(sat.id);
  rotation.publish(now + 3600_000);
  assert.equal(db.prepare('SELECT target_tournament_id FROM tournaments WHERE id=?').get(sat.id).target_tournament_id, target.id);
  const expanded=createPlayRotation(db,{releasedFormats:'audit',createBot:()=>1,registerBot:()=>{}});
  const future=now+100*HALF;
  expanded.publish(future);
  const classic=db.prepare("SELECT id FROM play_rotation_slots WHERE format='target' ORDER BY start_at LIMIT 1").get().id;
  const destination=()=>db.prepare('SELECT target_tournament_id dest FROM tournaments WHERE id=?').get(classic).dest;
  assert.ok(destination());
  db.prepare('UPDATE tournaments SET target_tournament_id=NULL WHERE id=?').run(classic);
  db.prepare("INSERT INTO transactions VALUES (?,'tourney_buyin'),(?,'tourney_refund')").run(classic,classic);
  expanded.publish(future);
  assert.equal(destination(),null,'a withdrawal does not unlock previously sold terms');
  db.exec('DELETE FROM transactions');
  db.prepare("INSERT INTO audit_log VALUES ('bind_satellite_target',?)").run(JSON.stringify({source_tournament_id:classic,target_tournament_id:null}));
  expanded.publish(future);
  assert.equal(destination(),null,'a manual unbinding is respected');
  db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(sat.id);
  const audit = createPlayRotation(db, { releasedFormats: 'audit' });
  assert.throws(() => audit.publish((satSlot + 1) * HALF), /booked future slots/);
  assert.equal(db.prepare('SELECT name FROM tournaments WHERE id=?').get(target.id).name, target.name);
  db.close();
});

test('audit cycle keeps the three classic formats alongside the full late-entry schedule', () => {
  const keys = [...FULL_CYCLE_FORMAT_KEYS, 'battle', 'target', 'pko'];
  const slots = rotationRows(Date.UTC(2026, 11, 20, 23, 55), { releasedFormats: 'audit' });
  assert.deepEqual(new Set(slots.slice(0, keys.length).map(s => s.key)), new Set(keys));
  for (const [i, slot] of slots.entries()) {
    if (i) assert.equal(Date.parse(slot.start_at) - Date.parse(slots[i-1].start_at), 1800000);
    if (i >= keys.length) assert.equal(slot.key, slots[i-keys.length].key);
    if (slot.targetKey && slots[i+slot.targetOffset]) assert.equal(slots[i+slot.targetOffset].key, slot.targetKey);
    assert.ok(botField(slot) >= 2);
  }
});

test('audit server publishes all formats and seats real opponents at every public cash table', async () => {
  const srv = await startServer({ env: { DANGG_PLAY_ROTATION: '1', DANGG_PLAY_ROTATION_FORMATS: 'audit', GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  try {
    const { data: { tables } } = await srv.get('/api/lobby');
    const cash = tables.filter(t => t.game !== 'spingold' && !t.private);
    assert.ok(cash.length);
    for (const t of cash) {
      assert.ok(t.bots > 0 && t.bots < t.seats, t.id);
      assert.equal(t.players, t.seated.length);
      assert.ok(t.seated.every(p => p.bot && p.stack > 0));
    }
    const db = openFixtureDb(srv.dataDir);
    try {
      for (let i=0; i<60; i++) {
        const slots = db.prepare("SELECT s.format, t.play_money, t.start_at FROM play_rotation_slots s JOIN tournaments t USING(id) WHERE s.id NOT LIKE 'play-rotation-cover-%' ORDER BY t.start_at").all();
        if (slots.length >= 48) {
          assert.equal(new Set(slots.map(s => s.format)).size, 19);
          assert.ok(slots.every(s => s.play_money === 1));
          const targets = db.prepare(`SELECT d.buyin, d.mode, d.start_at > t.start_at future
            FROM play_rotation_slots s JOIN tournaments t USING(id)
            LEFT JOIN tournaments d ON d.id=t.target_tournament_id WHERE s.format='target'
            AND s.id NOT LIKE 'play-rotation-cover-%'`).all();
          assert.ok(targets.length && targets.every(d=>d.future && d.buyin===200 && d.mode!=='SATELLITE'));
          const route = '/api/admin/rotation-health';
          assert.equal((await srv.get(route)).status,401);
          const token = await srv.login('admin','admin123');
          const health = await srv.get(route,{token});
          assert.equal(health.status,200);
          assert.deepEqual(health.data.alerts,[]);
          assert.ok(health.data.checked >= 47);
          return;
        }
        await sleep(100);
      }
      assert.fail('Missing half-hour audit schedule');
    } finally { db.close(); }
  } finally { await srv.stop(); }
});
