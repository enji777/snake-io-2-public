import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=pathToFileURL(resolve(process.env.SNAKE_QA_APP)+'/');
const game=new URL('online/game.mjs',root).href;
const sha='6f9de4861fe725cea6b1f911add3e7bfe087ad5ab0dbca8024271f10f569d123';
const anchor='  const active=snakes(room).filter(p=>p.alive);';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==game)return next(url,ctx);
 const source=readFileSync(new URL(url)),js=source.toString('utf8');
 if(createHash('sha256').update(source).digest('hex')!==sha||!js.includes(anchor)||
    js.indexOf(anchor)!==js.lastIndexOf(anchor))throw Error('witness_source_changed');
 applied=true;
 // Position the two signed loopback actors so their paths are separate.
 // All movement, room state, match result, rewards and wallet use production logic.
 const witness=`
    if(room.round?.phase==='active'&&room.tick===room.round.activeAt+1){
      for(const p of active){
        if(!['ForegroundGuard','ForegroundPeer'].includes(p.nick))continue;
        const x=105,y=p.nick==='ForegroundGuard'?245:500;
        Object.assign(p,{x,y,heading:0,turn:0,spin:0,boost:false,travel:0,
          body:Array.from({length:12},(_,i)=>({x:x-i*6,y}))});
      }
    }`;
 return {format:'module',source:js.replace(anchor,anchor+'\n'+witness),shortCircuit:true};
}});
const {makeUnifiedServer}=await import(new URL('server.mjs',root));
if(!applied)throw Error('witness_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:9,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
