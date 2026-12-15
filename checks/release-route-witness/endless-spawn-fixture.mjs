import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {registerHooks} from 'node:module';
const game=new URL('../../online/game.mjs',import.meta.url).href;
const sourceId='9ca63ab05eb2fa4f239c60333410ce3f15a8f8c37e75770158b39b0c9c981081';
const make="export function makeRoom(code,arena='night',training=false,wideTraining=false){";
const step='  const active=snakes(room).filter(p=>p.alive);';
registerHooks({load(url,context,next){
 if(url!==game)return next(url,context);
 const bytes=readFileSync(new URL(url)),source=bytes.toString('utf8');
 if(createHash('sha256').update(bytes).digest('hex')!==sourceId||source.split(step).length!==2||source.split(make).length!==2)
  throw Error('spawn_fixture_source_changed');
 const prepare=`
export function makeRoom(code,arena='night',training=false,wideTraining=false){
 const room=realMakeRoom(code,arena,training,wideTraining);
 room.random=()=>.5;
 return room;
}
function realMakeRoom(code,arena='night',training=false,wideTraining=false){`;
 const scene=`  if(room.rulesV2&&!room.round){
   const host=room.players.values().next().value;
   const blocked=process.env.QA_TAIL_ONLY==='1'?435:512;
   if(host?.alive){
    if(room.players.size===2)room.qaCrowdedTicks=(room.qaCrowdedTicks??0)+1;
    const x=(room.qaCrowdedTicks??0)>70?750:blocked;
    host.x=x;host.y=352;host.heading=host.turn=0;host.spin=0;host.shield=1200;
    host.body=Array.from({length:12},(_,i)=>({x:x-6*i,y:352}));
   }
   for(const bot of active.filter(p=>p.bot)){bot.x=120;bot.y=100;bot.heading=bot.turn=0;bot.shield=1200;}
   for(const bot of room.bots.values())if(!bot.alive)bot.deadAt=room.tick;
  }`;
 return {format:'module',shortCircuit:true,source:source.replace(make,prepare).replace(step,step+'\n'+scene)};
}});
const {makePublicBeta}=await import('../../deploy/public-beta.mjs');
const app=makePublicBeta({secure:false,gameplayV2:true});
process.once('SIGTERM',()=>void app.stop());
app.listen(0,'127.0.0.1');await once(app,'listening');console.log(app.address().port);
