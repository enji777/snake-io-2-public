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
  throw Error('recap_fixture_source_changed');
 // Feed the real wall collision branch twice. Match/wallet code is not
 // patched; these are synthetic positions and scores for UI coverage.
 const scene=`  if(room.rulesV2&&!room.round){
   const hero=room.players.values().next().value;
   if(hero?.nick==='RecapProbe'){
    if(!hero.alive){room.qaRecapDead=true;room.qaRecapTicks=0;}
    else{
     if(room.qaRecapDead){room.qaRecapDead=false;room.qaRecapLife=(room.qaRecapLife??0)+1;}
     const t=room.qaRecapTicks=(room.qaRecapTicks??0)+1;
     hero.score=(room.qaRecapLife??0)?8:23;
     hero.kills=(room.qaRecapLife??0)?1:2;
     hero.x=t===32?9:520;hero.y=350;
     hero.heading=hero.turn=t===32?Math.PI:0;hero.spin=0;hero.shield=1200;
     for(const food of room.food){food.x=200;food.y=620;}
     for(const bot of active.filter(p=>p.bot)){bot.x=120;bot.y=100;bot.heading=bot.turn=0;bot.shield=1200;}
    }
   }
  }`;
 return {format:'module',shortCircuit:true,source:source.replace(anchor,anchor+'\n'+scene)};
}});
const {makePublicBeta}=await import('../../deploy/public-beta.mjs');
const app=makePublicBeta({secure:false,gameplayV2:true});
process.once('SIGTERM',()=>void app.stop());
app.listen(0,'127.0.0.1');await once(app,'listening');console.log(app.address().port);
