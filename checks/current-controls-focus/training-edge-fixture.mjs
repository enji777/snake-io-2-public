import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';

const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='9ca63ab05eb2fa4f239c60333410ce3f15a8f8c37e75770158b39b0c9c981081';
const anchor='    const turning=steer(p.heading,p.spin,p.turn,dt,room.arena);';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const file=readFileSync(new URL(url)),js=file.toString('utf8');
 if(createHash('sha256').update(file).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('edge_fixture_source_changed');
 applied=true;
 // Choose a fixed path for the first human for this scenario only. The actual
 // simulation still advances the snake, collides, and serializes the result.
 const newSpawn=`    if(p.nick==='EdgeFixture'&&(room.round?room.round.phase==='active'&&room.tick===room.round.activeAt+7:room.tick===7)){
      p.x=world.width-205;p.y=world.height/2;p.heading=p.turn=p.spin=0;p.travel=0;
      p.body=Array.from({length:12},(_,i)=>({x:p.x-6*i,y:p.y}));
    }
`;
 return {format:'module',source:js.replace(anchor,newSpawn+anchor),shortCircuit:true};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('edge_fixture_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:8,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
