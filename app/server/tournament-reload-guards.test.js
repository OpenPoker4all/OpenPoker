import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const later = () => new Date(Date.now()+3600000).toISOString();

test('reload rules are frozen once registration closes and never combine with satellites', async () => {
  let srv = await startServer();
  const { dataDir } = srv;
  try {
    const admin = await srv.login('admin','admin123');
    const base = {buyin:100,fee:10,start_at:later(),starting_stack:1000};
    assert.equal((await srv.post('/api/admin/tournaments',{token:admin,body:{...base,id:'frozen'}})).status,200);
    await srv.stop();
    const db = new DatabaseSync(join(dataDir,'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare("UPDATE tournaments SET status='running' WHERE id='frozen'").run();
    db.close();
    srv = await startServer({dataDir});
    const token = await srv.login('admin','admin123');
    const changed = await srv.post('/api/admin/tournaments',{token,body:{...base,id:'frozen',reentry_max:2}});
    assert.equal(changed.status,400,JSON.stringify(changed.data));
    const sat = await srv.post('/api/admin/tournaments',{token,body:{...base,id:'sat',mode:'SATELLITE',reentry_max:1}});
    assert.equal(sat.status,400,JSON.stringify(sat.data));
    const user = (await srv.post('/api/auth/register',{body:{login:'hostsat',nick:'hostsat',password:'secret12'}})).data.token;
    const hosted = await srv.post('/api/tournaments/host',{token:user,body:{economy:'play_money',name:'Sat',mode:'SATELLITE',buyin:100,start_at:later(),reentry_max:1}});
    assert.equal(hosted.status,400,JSON.stringify(hosted.data));
  } finally { await srv.stop(); }
});
