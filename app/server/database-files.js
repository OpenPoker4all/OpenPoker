// SPDX-License-Identifier: AGPL-3.0-only
/** Whole-database work (copying, checking) away from the thread that runs the games. */
import { Worker } from 'node:worker_threads';

function runTask(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./database-file-worker.js', import.meta.url), { workerData });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Database worker ended early (${code})`))); // Ignored once settled.
  });
}

/** A consistent copy of the open database at `target`. A database held only in memory is copied here. */
export async function copyDatabase(db, target) {
  const source = db.location();
  if (!source) { db.prepare('VACUUM INTO ?').run(target); return; }
  await runTask({ task: 'copy', source, target });
}

/** What the open database holds that `file` does not: see countNewer() in admin-restore.js. */
export const compareDatabases = (db, file) => runTask({ task: 'compare', source: db.location(), file });

/** The answer of checkDatabaseFile() for a file. */
export const checkDatabase = (file) => runTask({ task: 'check', file });

/** A long read (a task of database-file-worker.js) on its own thread. A database held only in memory is read here. */
export function readAside(db, task, filters, read) {
  const source = db.location();
  return source ? runTask({ task, source, filters }) : read(db, filters);
}

/** A search that may read every hand. */
export const searchAside = (db, filters, search) => readAside(db, 'search', filters, search);
