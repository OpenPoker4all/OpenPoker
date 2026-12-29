// SPDX-License-Identifier: AGPL-3.0-only
// Copies, checks or searches a database file on its own thread, so running games never wait for it.
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { searchHands } from './admin-hands.js';
import { readAnalytics } from './analytics-read.js';
import { readBroadcastResults } from './broadcasts.js';
import { readClose } from './daily-close-read.js';
import { readFairPlay } from './fair-play-read.js';
import { checkDatabaseFile, countNewer } from './admin-restore.js';

const BUSY_TIMEOUT_MS = 5000;

function read(source, work) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    return work(db);
  } finally { db.close(); }
}

const TASKS = {
  copy: ({ source, target }) => read(source, (db) => { db.prepare('VACUUM INTO ?').run(target); }),
  compare: ({ source, file }) => read(source, (live) => read(file, (copy) => countNewer(live, copy))),
  check: ({ file }) => checkDatabaseFile(file),
  search: ({ source, filters }) => read(source, (db) => searchHands(db, filters)),
  analytics: ({ source, filters }) => read(source, (db) => readAnalytics(db, filters)),
  broadcasts: ({ source }) => read(source, readBroadcastResults),
  close: ({ source }) => read(source, readClose),
  fairPlay: ({ source, filters }) => read(source, (db) => readFairPlay(db, filters)),
};
parentPort.postMessage(TASKS[workerData.task](workerData) ?? null);
