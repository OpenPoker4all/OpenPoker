function fail(message,status=400){throw Object.assign(new Error(message),{status,code:'go_prize_tables_invalid'});}
function keys(value,allowed){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))fail('Use the supported prize-table fields.');
}
const positive=n=>Number.isSafeInteger(n)&&n>0;

// A supplied table is an exact promise for one field/pool, never a set of
// guessed weights to scale. Amounts and sums stay in whole PLAY chips.
export function normalizeGoPrizeTables(spec){
 keys(spec,['version','tables']);
 if(spec.version!==1||!Array.isArray(spec.tables)||!spec.tables.length||spec.tables.length>32)fail('Use version 1 with 1 to 32 exact prize tables.');
 const seen=new Set();let bandCount=0;
 const tables=spec.tables.map(table=>{
  keys(table,['qualifiers','pool','bands']);
  if(!positive(table.qualifiers)||table.qualifiers>5000||!positive(table.pool))fail('Use 1 to 5,000 qualifiers and a positive safe whole-chip pool.');
  const key=table.qualifiers+':'+table.pool;
  if(seen.has(key))fail('Each qualifier count and pool can have only one table.');seen.add(key);
  if(!Array.isArray(table.bands)||!table.bands.length||(bandCount+=table.bands.length)>2000)fail('Use 1 to 2,000 prize bands in total.');
  let next=1,total=0n;
  const bands=table.bands.map(band=>{
   keys(band,['from','to','amount']);
   if(!positive(band.from)||!positive(band.to)||band.from!==next||band.to<band.from||band.to>table.qualifiers||!positive(band.amount))fail('Prize bands must cover each place in order with positive whole-chip awards.');
   total+=BigInt(band.to-band.from+1)*BigInt(band.amount);next=band.to+1;
   return {from:band.from,to:band.to,amount:band.amount};
  });
  if(next!==table.qualifiers+1||total!==BigInt(table.pool))fail('Every qualifier must have an award and the awards must equal the pool.');
  return {qualifiers:table.qualifiers,pool:table.pool,bands};
 });
 tables.sort((a,b)=>a.qualifiers-b.qualifiers||a.pool-b.pool);
 return {version:1,tables};
}

export function createGoPrizeTables(db){
 db.exec(`CREATE TABLE IF NOT EXISTS flip_go_prize_tables(
  tournament_id TEXT NOT NULL,revision INTEGER NOT NULL,spec TEXT NOT NULL,
  actor TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(tournament_id,revision))`);
 const latest=id=>db.prepare('SELECT revision,spec FROM flip_go_prize_tables WHERE tournament_id=? ORDER BY revision DESC LIMIT 1').get(id);
 function booked(source,now=Date.now()){
  return source.status!=='registering'||!Number.isFinite(Date.parse(source.start_at))||Date.parse(source.start_at)<=now||Number(source.entrants)>0
   ||!!db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? LIMIT 1').get(source.id)
   ||!!db.prepare('SELECT 1 FROM flip_play_entries WHERE tournament_id=? LIMIT 1').get(source.id)
   ||!!db.prepare('SELECT 1 FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL LIMIT 1').get(source.id)
   ||!!db.prepare("SELECT 1 FROM transactions WHERE tournament_id=? AND kind='tourney_buyin' LIMIT 1").get(source.id);
 }
 function sourceOf(id){
  const source=db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
  if(!source||source.ruleset!=='play_flip_go'||!source.play_money||source.chip_economy||source.private)fail('Choose a public Play Money Flip & Go event.',404);
  return source;
 }
 function current(id){
  const row=latest(id);if(!row)return {revision:0,spec:null};
  const parsed=JSON.parse(row.spec);
  return {revision:row.revision,spec:parsed===null?null:normalizeGoPrizeTables(parsed)};
 }
 function read(id){const source=sourceOf(id);return {...current(id),locked:booked(source)};}
 function write({id,spec,actor,now=Date.now(),transactionOwned=false}){
  const normalized=spec===null?null:normalizeGoPrizeTables(spec),encoded=JSON.stringify(normalized);
  if(!transactionOwned)db.exec('BEGIN IMMEDIATE');
  try{
   const source=sourceOf(id);if(booked(source,now))fail('Prize tables are locked after the first booking or tournament start.',409);
   const previous=latest(id);
   if((previous?.spec??'null')===encoded){if(!transactionOwned)db.exec('COMMIT');return {...current(id),locked:false};}
   const revision=(previous?.revision??0)+1;
   db.prepare('INSERT INTO flip_go_prize_tables(tournament_id,revision,spec,actor) VALUES(?,?,?,?)').run(id,revision,encoded,String(actor||'admin'));
   db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES(?,?,?)').run(String(actor||'admin'),'save_go_prize_tables',JSON.stringify({tournamentId:id,revision}));
   if(!transactionOwned)db.exec('COMMIT');
   return {revision,spec:normalized,locked:false};
  }catch(error){if(!transactionOwned)db.exec('ROLLBACK');throw error;}
 }
 function select(id,pool,qualifiers){
  const selected=current(id),table=selected.spec?.tables.find(t=>t.pool===pool&&t.qualifiers===qualifiers);
  if(!table)return null;
  return {revision:selected.revision,payouts:table.bands.flatMap(b=>Array.from({length:b.to-b.from+1},(_,i)=>({place:b.from+i,amount:b.amount})))};
 }
 return {read,write,select,has:id=>current(id).spec!==null,hasHistory:id=>!!latest(id)};
}
