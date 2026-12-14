import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='9ca63ab05eb2fa4f239c60333410ce3f15a8f8c37e75770158b39b0c9c981081';
const anchor='    const turning=steer(p.heading,p.spin,p.turn,dt,room.arena);';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const file=readFileSync(new URL(url)),js=file.toString('utf8');
 if(createHash('sha256').update(file).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('queue_fixture_source_changed');
 applied=true;
 // Only these disposable fixture seats steer around separate circles.
 // Actual movement, collisions, clock, admission and results stay intact.
 const lanes=`    const cx={SeatHost:220,SeatPeer:512,NewNext:804}[p.nick];
    if(cx!==undefined && room.round?.phase==='active'){
      const cy=350,r=85;
      if(room.tick===room.round.activeAt+1){
        p.x=cx+r;p.y=cy;p.heading=Math.PI/2;p.spin=0;p.travel=0;
        p.body=Array.from({length:12},(_,i)=>({x:p.x,y:cy-6*i}));
      }
      const theta=Math.atan2(p.y-cy,p.x-cx)+.36;
      p.turn=Math.atan2(cy+r*Math.sin(theta)-p.y,cx+r*Math.cos(theta)-p.x);
    }
`;
 return {format:'module',source:js.replace(anchor,lanes+anchor),shortCircuit:true};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('queue_fixture_not_loaded');
const app=makeUnifiedServer({maxPlayers:3,dbPath:':memory:',roundOptions:{seconds:12,countdown:.36}});
let stopping;
function stop(){
 return stopping??=app.stop().catch(()=>{process.exitCode=1;});
}
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');
await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
