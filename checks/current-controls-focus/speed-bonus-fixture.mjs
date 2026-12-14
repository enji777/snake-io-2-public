import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='9ca63ab05eb2fa4f239c60333410ce3f15a8f8c37e75770158b39b0c9c981081';
const anchor='  if(room.rulesV2)awardEndlessPickups(room,active);';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const source=readFileSync(new URL(url)),js=source.toString('utf8');
 if(createHash('sha256').update(source).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('speed_pickup_fixture_source_changed');
 applied=true;
 // Insert one physical pickup at the real head, not a timer or snapshot.
 return {format:'module',source:js.replace(anchor,
  "  const probe=active.find(p=>p.alive&&!p.bot);\n"+
  "  if(room.rulesV2&&!room.round&&probe&&!room.speedPickupQaAt)room.speedPickupQaAt=room.tick+25;\n"+
  "  if(probe&&room.tick===room.speedPickupQaAt)(room.pickups??=[]).push({kind:'speed',x:probe.x,y:probe.y});\n"+anchor),
  shortCircuit:true};
}});
const {makePublicBeta}=await import('../../deploy/public-beta.mjs');
if(!applied)throw Error('speed_pickup_fixture_not_loaded');
const app=makePublicBeta({secure:false});
process.once('SIGTERM',()=>void app.stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
