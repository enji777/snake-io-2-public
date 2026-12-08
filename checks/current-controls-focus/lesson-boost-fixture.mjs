import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='3a90c47cd48c704b9e49cc6388b609a347b7f8679773cbe5cff497e5191619aa';
const anchor='    const idx=room.food.findIndex(f=>d2(f,p)<13**2);';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const source=readFileSync(new URL(url)),js=source.toString('utf8');
 if(createHash('sha256').update(source).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('pickup_fixture_source_changed');
 applied=true;
 // Insert a periodic pellet, not a score or fabricated snapshot. Normal physics,
 // the score counter and the normal SSE pipeline make the browser evidence.
 return {format:'module',source:js.replace(anchor,
  `    if(!p.bot&&room.round?.phase==='active'&&room.tick===room.round.activeAt+1){
      p.x=world.width*.38;p.y=world.height*.26;p.heading=p.turn=p.spin=0;p.travel=0;
      p.body=Array.from({length:12},(_,i)=>({x:p.x-i*6,y:p.y}));
    }
    if(!p.bot&&room.round?.phase==='active'&&room.tick>=room.round.activeAt+14&&room.tick%12===0)addFood(room,p.x,p.y);
`+anchor),
  shortCircuit:true};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('pickup_fixture_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:14,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
