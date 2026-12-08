import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='6f9de4861fe725cea6b1f911add3e7bfe087ad5ab0dbca8024271f10f569d123';
const anchor='players:snakes(room).map(p=>';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const source=readFileSync(new URL(url)),js=source.toString('utf8');
 if(createHash('sha256').update(source).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('trail_fixture_source_changed');
 applied=true;
 // Only the observed drawing scene is artificial, not the join or stream
 // plumbing. One real loopback seat; seven fake render-only snakes.
 const food='food:room.food.map(f=>[rounded(f.x),rounded(f.y)])';
 if(!js.includes(food))throw Error('trail_fixture_food_source_changed');
 return {format:'module',source:js.replace(anchor,'players:qaTrails(snakes(room)).map(p=>').replace(food,'food:[]')+`
function qaTrails(players){
 const own=players[0];if(!own)return [];
 const body=(x,y,end)=>Array.from({length:108},(_,i)=>({x:x+(end-x)*i/107,y}));
 const rows=['#55f3a5','#ff916a','#bea4ff','#58dcff','#ffe069','#ff8ac4','#91bbd7','#55f3a5'];
 const lay=(p,i)=>{const x=i===0?668:672,y=148+i*54;
   return {...p,x,y,color:rows[i],body:body(x,y,236),alive:true,shield:i===7?1:0,boost:false,turn:0,heading:0,bodySerial:0};};
 return [lay(own,0),...Array.from({length:7},(_,i)=>lay(
   {...own,id:'qa-render-'+i,nick:'Color '+(i+1)},i+1))];
}
`,shortCircuit:true};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('trail_fixture_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:'});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
