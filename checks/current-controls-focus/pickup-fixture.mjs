import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='6f9de4861fe725cea6b1f911add3e7bfe087ad5ab0dbca8024271f10f569d123';
const anchor='    const idx=room.food.findIndex(f=>d2(f,p)<13**2);';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const source=readFileSync(new URL(url)),js=source.toString('utf8');
 if(createHash('sha256').update(source).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('pickup_fixture_source_changed');
 applied=true;
 // Insert one pellet, not a score or fabricated snapshot. Normal physics,
 // the score counter and the normal SSE pipeline make the browser evidence.
 return {format:'module',source:js.replace(anchor,
  "    if(!p.bot&&room.round?.phase==='active'&&room.tick===room.round.activeAt+7)addFood(room,p.x,p.y);\n"+anchor),
  shortCircuit:true};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('pickup_fixture_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:7,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
