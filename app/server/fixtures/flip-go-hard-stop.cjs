// Disposable child process only. Crash immediately after the Go transition
// commits, before an away player's first automatic fold can settle a hand.
const {DatabaseSync}=require('node:sqlite');
const prepare=DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare=function(sql,...args){
  const stmt=prepare.call(this,sql,...args);
  if(/^UPDATE flip_event_state SET stage='go' WHERE event=\?$/i.test(sql.trim())){
    const run=stmt.run.bind(stmt);
    stmt.run=(...params)=>{
      const result=run(...params);
      if(result.changes && params[0]===process.env.TEST_CRASH_AT_GO)process.kill(process.pid,'SIGKILL');
      return result;
    };
  }
  return stmt;
};
