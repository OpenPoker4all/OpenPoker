// SPDX-License-Identifier: AGPL-3.0-only
import { randomInt } from 'node:crypto';

export const bountyMode = t => t?.mode === 'BOUNTY' || t?.mode === 'MYSTERY';
// The existing event field is a whole-chip allocation *within* the entry price.
export function bountyPart(t) {
  if (!bountyMode(t)) return 0;
  return Math.min(t.buyin, Math.max(0, Math.floor(t.bounty || t.buyin / 2)));
}

// The Mystery phase a knockout is judged in. While entrants are still being seated, the
// registrant count bounds the field. Once registration closes, the seated field is
// authoritative: a bust settles before it is recorded, so the busted player still counts
// and left<=places means they finished in a paid place.
export function mysteryField({ closed, remaining, registrants, places }) {
  const left = closed ? remaining : Math.max(remaining, registrants);
  return { left, places, closed };
}

// Largest remainders, preserving the covering pot's odd-chip order on ties.
function split(total, weights) {
  const sum = weights.reduce((n,w) => n + BigInt(w), 0n);
  const products = weights.map(w => BigInt(total) * BigInt(w));
  const shares = products.map(p => Number(p / sum));
  const order = products.map((p,i) => ({i,rem:p % sum})).sort((a,b) => Number(b.rem-a.rem));
  const extra = total - shares.reduce((a,b) => a+b,0);
  for (let i=0;i<extra;i++) shares[order[i].i]++;
  return shares;
}

export function bountyLedger(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS bounty_heads(event TEXT, user INTEGER, stake INTEGER NOT NULL, head INTEGER NOT NULL,
    busted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(event,user));
    CREATE TABLE IF NOT EXISTS bounty_draws(event TEXT PRIMARY KEY, envelopes TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bounty_cash(event TEXT, source TEXT, user INTEGER, amount INTEGER NOT NULL,
      PRIMARY KEY(event,source,user));`);
  const statements = new Map();
  function sql(query) {
    if (!statements.has(query)) statements.set(query, db.prepare(query));
    return statements.get(query);
  }
  function atomic(fn) {
    if (db.isTransaction) return fn();
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const entrant = (t,id) => sql('SELECT * FROM bounty_heads WHERE event=? AND user=?').get(t.id,id);
  const head = (t,id) => entrant(t,id)?.head ?? 0;
  const reserve = t => sql('SELECT COALESCE(SUM(stake),0) n FROM bounty_heads WHERE event=?').get(t.id).n
    - sql('SELECT COALESCE(SUM(amount),0) n FROM bounty_cash WHERE event=?').get(t.id).n;
  function credit(t, source, id, n, pay) {
    if (!n) return;
    sql('INSERT INTO bounty_cash VALUES(?,?,?,?)').run(t.id,source,id,n);
    pay(id,n,source);
  }
  function envelopes(t, places) {
    const row = sql('SELECT envelopes FROM bounty_draws WHERE event=?').get(t.id);
    if (row) return JSON.parse(row.envelopes);
    if (!places) return [];
    const n = Math.min(places, reserve(t));
    if (!n) return [];
    // One large envelope, a middle tier, and a majority of small envelopes.
    const amounts = split(reserve(t)-n, Array.from({length:n},(_,i)=> i===0 ? 8 : i<n/3 ? 3 : 1)).map(x=>x+1);
    sql('INSERT INTO bounty_draws VALUES(?,?)').run(t.id,JSON.stringify(amounts));
    return amounts;
  }
  return {
    initializeRuns(eligible = () => true) {
      atomic(() => {
        // House events reuse the row. Retire its old ledger in the same write
        // that advances the schedule, including empty and underfilled runs.
        db.exec(`CREATE TRIGGER IF NOT EXISTS bounty_next_run AFTER UPDATE OF start_at ON tournaments
          WHEN NEW.start_at IS NOT OLD.start_at AND NEW.status='registering'
          BEGIN
            DELETE FROM bounty_heads WHERE event=OLD.id;
            DELETE FROM bounty_draws WHERE event=OLD.id;
            DELETE FROM bounty_cash WHERE event=OLD.id;
          END`);
        // A finished or cancelled event reopened by status alone (same start, or
        // straight to running) is also a new run, matching tournament_new_run.
        db.exec(`CREATE TRIGGER IF NOT EXISTS bounty_reopen_run AFTER UPDATE OF status ON tournaments
          WHEN OLD.status IN ('completed','cancelled') AND NEW.status IN ('registering','running')
          BEGIN
            DELETE FROM bounty_heads WHERE event=OLD.id;
            DELETE FROM bounty_draws WHERE event=OLD.id;
            DELETE FROM bounty_cash WHERE event=OLD.id;
          END`);
        // Pre-funded-ledger rooms have receipts but no heads. Rebuild only those
        // rooms; an ordinary restart must preserve carried heads and spent draws.
        for (const t of sql(`SELECT * FROM tournaments WHERE status='running' AND COALESCE(chip_economy,0)=0
          AND mode IN ('BOUNTY','MYSTERY') AND NOT EXISTS
          (SELECT 1 FROM bounty_heads WHERE event=tournaments.id)`).all()) {
          if (!eligible(t)) continue;
          const stake = bountyPart(t);
          sql(`INSERT INTO bounty_heads(event,user,stake,head,busted)
            SELECT a.tournament_id,a.user_id,? * a.entry_count,CASE WHEN r.user_id IS NULL THEN 0 ELSE ? END,r.user_id IS NULL
            FROM tourney_award_entries a LEFT JOIN tourney_regs r
            ON r.tournament_id=a.tournament_id AND r.user_id=a.user_id
            WHERE a.tournament_id=? AND a.entry_id IS NOT NULL`).run(stake,t.mode==='BOUNTY'?stake:0,t.id);
        }
      });
    },
    head, remaining: t => envelopes(t,0),
    // An entrant's bounty money in the ledger. Every re-entry raises it, so it names the entry.
    stake: (t,id) => entrant(t,id)?.stake ?? 0,
    open: (t,places) => atomic(()=>envelopes(t,places)),
    enter(t,id,entryCount = 1) {
      const n = bountyPart(t);
      sql(`INSERT INTO bounty_heads(event,user,stake,head) VALUES(?,?,?,?)
        ON CONFLICT(event,user) DO UPDATE SET stake=excluded.stake, head=excluded.head, busted=0 WHERE excluded.stake > stake`).run(t.id,id,n * entryCount,t.mode==='BOUNTY'?n:0);
    },
    knockout(t,id,winners,{closed,left,places},pay) {
      return atomic(() => {
        const victim = entrant(t,id);
        if (!victim || victim.busted) return;
        const eligible = winners.filter(w=>w.amount>0 && w.id!==id && entrant(t,w.id));
        let cash = Math.ceil(victim.head/2);
        const carry = victim.head-cash;
        if (t.mode==='MYSTERY' && closed && eligible.length) {
          const bag = envelopes(t,places);
          if (left<=places && bag.length) {
            [cash] = bag.splice(randomInt(bag.length),1);
            sql('UPDATE bounty_draws SET envelopes=? WHERE event=?').run(JSON.stringify(bag),t.id);
          }
        }
        // busted holds the bust order (1 = first out) so a bot champion can hand the reserve to the best-placed human.
        sql('UPDATE bounty_heads SET head=0,busted=(SELECT COALESCE(MAX(busted),0)+1 FROM bounty_heads WHERE event=?) WHERE event=? AND user=?').run(t.id,t.id,id);
        if (!eligible.length) return;
        const weights = eligible.map(w=>w.amount);
        const shares = split(cash,weights), adds = split(carry,weights);
        eligible.forEach((w,i)=>{
          credit(t,victim.stake > bountyPart(t) ? `${id}:entry:${victim.stake / bountyPart(t)}` : String(id),w.id,shares[i],pay);
          if (adds[i]) sql('UPDATE bounty_heads SET head=head+? WHERE event=? AND user=?').run(adds[i],t.id,w.id);
        });
        return eligible.map((w,i)=>({winnerId:w.id,winnerNick:w.nick,amount:shares[i],added:adds[i]}));
      });
    },
    finish(t,id,pay) {
      return atomic(()=>{
        const payee = entrant(t,id) ? id : sql('SELECT user FROM bounty_heads WHERE event=? ORDER BY busted=0 DESC, busted DESC, user LIMIT 1').get(t.id)?.user;
        if (payee === undefined) return;
        credit(t,'champion',payee,reserve(t),pay);
        sql('UPDATE bounty_heads SET head=0 WHERE event=? AND head<>0').run(t.id);
        sql("UPDATE bounty_draws SET envelopes='[]' WHERE event=?").run(t.id);
      });
    },
    // An entrant refunded before play (never seated) takes their stake back out of the
    // reserve, so the champion is not later paid that same money. Only an untouched stake
    // can leave whole; anything that already moved bounty money must not be refunded.
    withdraw(t, id) {
      return atomic(() => {
        const row = entrant(t,id);
        if (!row) return 0;
        const untouched = !row.busted && row.head === (t.mode === 'BOUNTY' ? row.stake : 0)
          && !sql('SELECT 1 FROM bounty_cash WHERE event=? AND (user=? OR source=?)').get(t.id,id,String(id))
          && !sql('SELECT 1 FROM bounty_draws WHERE event=?').get(t.id);
        if (!untouched) throw new Error('Bounty stake already in play; cannot refund it whole');
        sql('DELETE FROM bounty_heads WHERE event=? AND user=?').run(t.id,id);
        return row.stake;
      });
    },
    // A cancelled event returns each listed entrant's stake netted against what the bounty
    // ledger still owes them: their own head, plus an equal part of any unassigned reserve
    // (Mystery envelopes not yet drawn), shared by survivors first. Bounty cash already
    // paid stands, so refunds plus bounty cash equal the bounty money taken in.
    cancel(t, users) {
      return atomic(() => {
        const rows = [...new Set(users)].sort((a,b)=>a-b).map(id=>entrant(t,id)).filter(Boolean);
        const result = new Map(rows.map(r=>[r.user,{stake:r.stake,share:r.head}]));
        const leftover = reserve(t) - rows.reduce((n,r)=>n+r.head,0);
        const alive = rows.filter(r=>!r.busted);
        const sharers = alive.length ? alive : rows;
        if (leftover > 0 && sharers.length) {
          split(leftover, sharers.map(()=>1)).forEach((n,i)=>{ result.get(sharers[i].user).share += n; });
        }
        for (const [user,{share}] of result) {
          if (share) sql('INSERT OR IGNORE INTO bounty_cash VALUES(?,?,?,?)').run(t.id,'cancel',user,share);
        }
        sql('UPDATE bounty_heads SET head=0 WHERE event=? AND head<>0').run(t.id);
        sql("UPDATE bounty_draws SET envelopes='[]' WHERE event=?").run(t.id);
        return result;
      });
    },
  };
}
