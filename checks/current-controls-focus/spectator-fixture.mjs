import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='6f9de4861fe725cea6b1f911add3e7bfe087ad5ab0dbca8024271f10f569d123';
const anchor='  const active=snakes(room).filter(p=>p.alive);';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const source=readFileSync(new URL(url)),js=source.toString('utf8');
 if(createHash('sha256').update(source).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('spectator_fixture_source_changed');
 applied=true;
 // Place two local synthetic seats on opposite sides without changing
 // the scoring or collision logic. The first snakes into an ordinary wall.
 const witness=`  if(room.round?.phase==='active'&&room.tick===room.round.activeAt+10){
    for(const p of active){
      if(p.nick==='ObserveFirst'){p.x=9;p.y=280;p.heading=p.turn=Math.PI;p.spin=0;p.boost=false;}
      if(p.nick==='FarSurvivor'){p.x=840;p.y=360;p.heading=p.turn=Math.PI;p.spin=0;p.boost=false;}
    }
  }`;
 return {format:'module',source:js.replace(anchor,anchor+'\n'+witness),shortCircuit:true};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('spectator_fixture_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:4,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
