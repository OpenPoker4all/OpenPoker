import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

test('admin creates each supported cash variant and it appears in the public lobby', async()=>{
  const s=await startServer();
  try{
    const token=await s.login('admin','admin123');
    for(const game of ['holdem','omaha','omaha5','shortdeck','rush','rushplo','aof']){
      const id='audit-cash-'+game, body={id,name:id,game,sb:100,bb:200,min_buyin:2000,max_buyin:20000,seats:6};
      const response=await s.post('/api/admin/tables',{token,body});
      assert.equal(response.status,200,JSON.stringify(response.data));
      const lobby=await s.get('/api/tables');
      assert.equal(lobby.data.tables.find(t=>t.id===id)?.game,game);
    }
  } finally {await s.stop();}
});
