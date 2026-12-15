import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='9ca63ab05eb2fa4f239c60333410ce3f15a8f8c37e75770158b39b0c9c981081';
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
      if(process.env.WATCH_CYCLE==='1'){
        const score={FarSurvivor:100,WestSurvivor:200,EastSurvivor:300}[p.nick];
        if(score)p.score=score;
      }
      if(p.nick==='ObserveFirst'){p.x=9;p.y=280;p.heading=p.turn=Math.PI;p.spin=0;p.boost=false;}
      if(p.nick==='FarSurvivor'){p.x=840;p.y=360;p.heading=p.turn=Math.PI;p.spin=0;p.boost=false;}
      if(p.nick==='WestSurvivor'){p.x=100;p.y=140;p.heading=p.turn=0;p.spin=0;p.boost=false;}
      if(p.nick==='EastSurvivor'){p.x=850;p.y=555;p.heading=p.turn=Math.PI;p.spin=0;p.boost=false;}
    }
  }
  if(process.env.WATCH_CYCLE==='1'&&room.round?.phase==='active'&&room.tick>room.round.activeAt+10){
    for(const p of active){
      // Keep local witnesses on three distinct tracks long enough to reconnect.
      if(p.nick==='FarSurvivor'&&p.x<420||p.nick==='EastSurvivor'&&p.x<520||p.nick==='WestSurvivor'&&p.x>350){
        p.heading=p.turn=p.nick==='WestSurvivor'?Math.PI:0;p.spin=0;p.boost=false;
      }
      if(p.nick==='FarSurvivor'&&p.x>850||p.nick==='EastSurvivor'&&p.x>870||p.nick==='WestSurvivor'&&p.x<100){
        p.heading=p.turn=p.nick==='WestSurvivor'?0:Math.PI;p.spin=0;p.boost=false;
      }
    }
  }`;
 return {format:'module',source:js.replace(anchor,anchor+'\n'+witness),shortCircuit:true};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('spectator_fixture_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:process.env.WATCH_CYCLE==='1'?12:4,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
