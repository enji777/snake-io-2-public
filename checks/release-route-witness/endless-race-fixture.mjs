import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {registerHooks} from 'node:module';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sourceId='9ca63ab05eb2fa4f239c60333410ce3f15a8f8c37e75770158b39b0c9c981081';
const anchor='  const active=snakes(room).filter(p=>p.alive);';
registerHooks({load(url,context,next){
 if(url!==game)return next(url,context);
 const bytes=readFileSync(new URL(url)),source=bytes.toString('utf8');
 if(createHash('sha256').update(bytes).digest('hex')!==sourceId||source.split(anchor).length!==2)
  throw Error('race_fixture_source_changed');
 // Two actual client seats, fixture geometry only. Award, movement,
 // collisions, streaming and the bonus-duration HUD are production code.
 const scene=`  if(room.rulesV2&&!room.round&&!room.training){
   const near=active.find(p=>p.nick==='RaceNear'),far=active.find(p=>p.nick==='RaceFar');
   if(near&&far){
    const t=room.qaRaceTicks=(room.qaRaceTicks??0)+1;
    if(t<=23||t>=25){
     for(const [p,y] of [[near,353],[far,334]]){
      p.x=470;p.y=y;p.heading=p.turn=0;p.spin=0;p.shield=1200;
     }
    }else if(t===24){
     for(const [p,y] of [[near,353],[far,334]]){
      p.x=494.72;p.y=y;p.heading=p.turn=0;p.spin=0;p.shield=0;
      p.body=Array.from({length:12},(_,i)=>({x:p.x-6*i,y}));
     }
     room.pickups=[{kind:'speed',x:500,y:350}];
    }
    for(const bot of active.filter(p=>p.bot)){
     bot.x=130;bot.y=120;bot.heading=bot.turn=0;bot.spin=0;bot.shield=1200;
    }
   }else for(const p of active){p.x=470;p.y=353;p.heading=p.turn=0;p.spin=0;p.shield=1200;}
  }`;
 return {format:'module',shortCircuit:true,source:source.replace(anchor,anchor+'\n'+scene)};
}});
const {makePublicBeta}=await import('../../deploy/public-beta.mjs');
const app=makePublicBeta({secure:false,gameplayV2:true});
process.once('SIGTERM',()=>void app.stop());
app.listen(0,'127.0.0.1');await once(app,'listening');console.log(app.address().port);
