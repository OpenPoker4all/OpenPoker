// SPDX-License-Identifier: AGPL-3.0-only
/** How each release has behaved: requests answered, how many failed inside the server, and how often it started. */
const KEEP = 40;

/** @param {{ db: any, commit: string | null, now?: () => Date }} deps */
export function createReleaseHealth({ db, commit, now = () => new Date() }) {
  db.exec(`CREATE TABLE IF NOT EXISTS release_health (
    sha TEXT PRIMARY KEY, first_at TEXT NOT NULL, last_at TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, starts INTEGER NOT NULL DEFAULT 0)`);
  let requests = 0;
  let errors = 0;
  const add = (starts) => {
    const at = now().toISOString();
    db.prepare(`INSERT INTO release_health (sha,first_at,last_at,requests,errors,starts) VALUES (?,?,?,?,?,?)
      ON CONFLICT(sha) DO UPDATE SET last_at=excluded.last_at, requests=requests+excluded.requests, errors=errors+excluded.errors, starts=starts+excluded.starts`)
      .run(commit, at, at, requests, errors, starts);
    requests = 0;
    errors = 0;
  };
  if (commit) add(1);
  return {
    count(status) { requests += 1; if (status >= 500) errors += 1; },
    /** A busy database must not stop the games over a statistic: the counts wait for the next save. */
    save() {
      if (!commit || !requests) return;
      try { add(0); } catch (error) { console.error('release health not saved, will retry', error); }
    },
    list: () => db.prepare('SELECT * FROM release_health ORDER BY last_at DESC LIMIT ?').all(KEEP),
  };
}
