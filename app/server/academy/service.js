// SPDX-License-Identifier: AGPL-3.0-only
import { randomInt, randomUUID, createHash } from 'node:crypto';
import { newGame, play, snapshot } from './game.js';
import { progress } from './checkpoint.js';
import { reportMailer } from './mail.js';

const hour = 3600000;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const fail = (error) => ({ error });
export function createAcademy(db, send = reportMailer(), now = Date.now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS academy_games(
      id TEXT PRIMARY KEY, owner INTEGER NOT NULL, updated INTEGER NOT NULL, data TEXT NOT NULL,
      recipient TEXT, done INTEGER DEFAULT 0, turn INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS academy_owner ON academy_games(owner,updated);
    CREATE TABLE IF NOT EXISTS academy_policies(id TEXT PRIMARY KEY, memory TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS academy_outbox(
      id TEXT PRIMARY KEY, owner INTEGER, recipient TEXT, body TEXT, status TEXT, attempts INTEGER, due INTEGER, created INTEGER);
  `);
  const challenges = new Map(),
    limits = new Map();
  function limit(key, max, window) {
    const row = limits.get(key);
    if (!row || row.until <= now()) limits.set(key, { count: 1, until: now() + window });
    else if (++row.count > max) return true;
    return false;
  }
  async function verify(owner, network, email) {
    if (!send) return fail('Email is unavailable. You can still download the review.');
    if (
      typeof email !== 'string' ||
      email.length > 200 ||
      !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)
    )
      return fail('Enter a valid email address.');
    if (
      limit('user:' + owner, 3, hour) ||
      limit('ip:' + network, 12, hour) ||
      limit('address:' + email.toLowerCase(), 3, hour) ||
      limit('global', 150, hour)
    )
      return fail('Too many requests. Try again in an hour.');
    const code = String(randomInt(100000, 1000000));
    const challenge = { email, hash: digest(code), expires: now() + 600000, remaining: 5 };
    challenges.set(owner, challenge);
    try {
      await send({
        to: email,
        id: randomUUID(),
        subject: 'Verify your Beat the Bots report address',
        text:
          'Your verification code is ' +
          code +
          '. It expires in 10 minutes. Ignore this message if you did not request a tournament report.',
      });
      return { requested: true };
    } catch {
      return fail('Verification email unavailable. Try again later or play without email.');
    }
  }
  async function flush() {
    if (!send) return;
    const job = db
      .prepare("SELECT * FROM academy_outbox WHERE status='queued' AND due<=? ORDER BY due LIMIT 1")
      .get(now());
    if (!job) return;
    const claim = db
      .prepare(
        "UPDATE academy_outbox SET due=?, attempts=attempts+1 WHERE id=? AND status='queued' AND due<=?",
      )
      .run(now() + 60000, job.id, now());
    if (!claim.changes) return;
    let status = 'sent';
    try {
      if (now() - job.created >= 23 * hour) status = 'failed';
      else
        await send({
          to: job.recipient,
          id: job.id,
          subject: 'Your Beat the Bots tournament analysis',
          text: 'Your complete review is attached. It includes every hand, finishing positions and the decisions from each bot’s perspective.',
          attachment: job.body,
        });
    } catch {
      status = job.attempts >= 4 ? 'failed' : 'queued';
    }
    db.prepare('UPDATE academy_outbox SET status=?,due=?,body=?,recipient=? WHERE id=?').run(
      status,
      now() + 60000 * 2 ** job.attempts,
      status === 'queued' ? job.body : null,
      status === 'queued' ? job.recipient : null,
      job.id,
    );
  }
  function forget(owner) {
    challenges.delete(owner);
    db.prepare('DELETE FROM academy_policies WHERE id IN (SELECT id FROM academy_games WHERE owner=?)').run(
      owner,
    );
    db.prepare('DELETE FROM academy_games WHERE owner=?').run(owner);
    db.prepare('DELETE FROM academy_outbox WHERE owner=?').run(owner);
  }
  function clean() {
    for (const [k, v] of challenges) if (v.expires <= now()) challenges.delete(k);
    for (const [k, v] of limits) if (v.until <= now()) limits.delete(k);
    db.prepare('DELETE FROM academy_games WHERE updated<?').run(now() - 24 * hour);
    db.prepare('DELETE FROM academy_policies WHERE id NOT IN (SELECT id FROM academy_games)').run();
    db.prepare('DELETE FROM academy_outbox WHERE created<?').run(now() - 24 * hour);
  }
  async function handle(owner, network, input) {
    if (!input || typeof input !== 'object' || limit('actions:' + owner, 150, 60000))
      return fail('Please wait a minute and try again.');
    const { op, id, turn, email, code, emailReport } = input;
    if (op === 'progress') return { progress: progress(input.bot) };
    if (op === 'code') return verify(owner, network, email);
    const latest = db
      .prepare(
        'SELECT * FROM academy_games WHERE owner=? AND updated>? ORDER BY updated DESC,rowid DESC LIMIT 1',
      )
      .get(owner, now() - 24 * hour);
    if (op === 'start') {
      if (latest && !latest.done) return fail('Resume your current tournament.');
      if (limit('starts:' + owner, 20, hour)) return fail('Tournament limit reached. Try again later.');
      let recipient = null;
      if (emailReport === true) {
        const c = challenges.get(owner);
        if (
          !send ||
          !c ||
          c.expires <= now() ||
          c.remaining-- <= 0 ||
          c.email !== email ||
          typeof code !== 'string' ||
          digest(code) !== c.hash
        )
          return fail('Check your address and code, or request a new code.');
        recipient = c.email;
      }
      challenges.delete(owner);
      const game = newGame(),
        gameId = randomUUID();
      const pinned = snapshot(game);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (latest) {
          db.prepare('DELETE FROM academy_policies WHERE id=?').run(latest.id);
          db.prepare('DELETE FROM academy_games WHERE id=?').run(latest.id);
        }
        if (pinned) db.prepare('INSERT INTO academy_policies VALUES(?,?)').run(gameId, pinned);
        db.prepare('INSERT INTO academy_games(id,owner,updated,data,recipient) VALUES(?,?,?,?,?)').run(
          gameId,
          owner,
          now(),
          JSON.stringify(game),
          recipient,
        );
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { id: gameId, emailReport: !!recipient, ...(await play(game, null, pinned)) };
    }
    if (op === 'resume' && !latest) return { ready: true, mailAvailable: !!send };
    if (!latest || (op !== 'resume' && (id !== latest.id || turn !== latest.turn || latest.done)))
      return fail('Tournament changed. Reopen to resume.');
    if (!['resume', 'move', 'cancelEmail'].includes(op)) return fail('Invalid request.');
    const game = JSON.parse(latest.data);
    if (op === 'cancelEmail') {
      db.prepare('UPDATE academy_games SET recipient=NULL WHERE id=? AND done=0').run(latest.id);
      latest.recipient = null;
    }
    if (op === 'move' && !input.choice) return fail('Choose an action.');
    const pinned = db.prepare('SELECT memory FROM academy_policies WHERE id=?').get(latest.id)?.memory;
    const result = await play(game, op === 'move' ? input.choice : null, pinned);
    if (!result) return fail('Choose a legal action.');
    if (op === 'move') {
      db.exec('BEGIN IMMEDIATE');
      try {
        const changed = db
          .prepare(
            'UPDATE academy_games SET updated=?,turn=turn+1,data=?,done=?,recipient=CASE WHEN ? THEN NULL ELSE recipient END WHERE id=? AND turn=? AND done=0 AND recipient IS ?',
          )
          .run(now(), JSON.stringify(game), +!!result.done, +!!result.done, id, turn, latest.recipient);
        if (!changed.changes) {
          db.exec('ROLLBACK');
          return fail('Tournament changed. Reopen to resume.');
        }
        if (result.done && latest.recipient)
          db.prepare("INSERT INTO academy_outbox VALUES(?,?,?,?,'queued',0,?,?)").run(
            id,
            owner,
            latest.recipient,
            result.full,
            now(),
            now(),
          );
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    const delivery = db
      .prepare('SELECT status FROM academy_outbox WHERE id=? AND owner=?')
      .get(latest.id, owner)?.status;
    return { ...result, id: latest.id, emailReport: !!latest.recipient, mailAvailable: !!send, delivery };
  }
  return { handle, flush, clean, forget };
}
