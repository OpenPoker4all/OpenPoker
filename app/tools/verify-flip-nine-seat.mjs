import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const vite=await createServer({optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});
try{
 const {FlipTableScene}=await vite.ssrLoadModule('/src/components/tournaments/FlipTableScene.tsx');
 const players=Array.from({length:9},(_,seat)=>({id:seat+1,seat,nick:'Player '+(seat+1),stack:seat===8?9000:0,state:seat===8?'qualified':'eliminated',bonus:0,cards:[]}));
 const showdown={round:1,pot:9000,hands:[{id:9,cards:['Ah','Ad']}],boards:[{cards:['As','3h','9s','4s','6h'],awards:[{id:9,amount:9000}]}]};
 const render=players=>renderToStaticMarkup(createElement(FlipTableScene,{table:{state:'finalized',players,showdown}}));
 const html=render(players);
 assert.match(html,/Seat 9 · Player 9/);
 const seat=html.split('aria-label="Seat 9 · Player 9"')[1].split('flip-scene-center')[0];
 assert.equal((seat.match(/class="flip-scene-card"/g)||[]).length,2);
 assert.match(seat,/>9,000<\/span>/);assert.match(seat,/Player 9 won 9,000/);
 assert.doesNotMatch(render(players.slice(0,8)),/place-8/);
 console.log('Legacy seat nine renders both cards, closing stack and award; eight-seat layout preserved.');
}finally{await vite.close()}
