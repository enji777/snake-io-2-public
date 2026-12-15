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
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('map_fixture_source_changed');
 applied=true;
 // Owned loopback only. Position an off-screen speed bonus, hold the
 // synthetic seat far away, then approach so the real pickup logic consumes it.
 const witness=`  if(room.rulesV2){
    const p=active.find(p=>p.nick==='MapWitness'&&!p.bot);
    if(p){
     room.qaMapTicks=(room.qaMapTicks??0)+1;
     const t=room.qaMapTicks;
     if(t<=76||room.round){
      p.x=350;p.y=352;p.heading=p.turn=0;p.spin=0;p.shield=1200;
      // Do not let a randomly placed bot collect the only witness first.
      for(const bot of active.filter(q=>q.bot)){bot.x=100;bot.y=100;bot.heading=bot.turn=0;bot.spin=0;bot.shield=1200;}
     }else if(t===77){
      p.x=890;p.y=352;p.heading=p.turn=0;p.spin=0;p.shield=1200;
     }else if(t<=300){
      // Keep the witness away from the boundary while both real
      // authoritative countdowns run to completion.
      p.x=870;p.y=352;p.heading=p.turn=Math.PI;p.spin=0;p.shield=1200;
      if(t===80)room.pickups=[{kind:'double',x:865,y:352}];
     }
     if(t===2)room.pickups=[{kind:'speed',x:900,y:352}];
    }
  }`;
 return {format:'module',source:js.replace(anchor,anchor+'\n'+witness),shortCircuit:true};
}});
const {makePublicBeta}=await import('../../deploy/public-beta.mjs');
if(!applied)throw Error('map_fixture_not_loaded');
const app=makePublicBeta({secure:false,gameplayV2:true});
process.once('SIGTERM',()=>void app.stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(app.address().port);
