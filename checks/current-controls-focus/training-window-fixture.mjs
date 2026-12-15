import {once} from 'node:events';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';

// Local QA only: keep the student's rendering path intact without a
// random bot collision ending the short diagnostic witness early.
const game=new URL('../../online/game.mjs',import.meta.url).href;
const sha='9ca63ab05eb2fa4f239c60333410ce3f15a8f8c37e75770158b39b0c9c981081';
const anchor='  if(training)for(let i=1;i<=2;i++)';
let applied=false;
registerHooks({load(url,ctx,next){
 const result=next(url,ctx);
 if(url!==game)return result;
 const source=Buffer.from(result.source).toString('utf8');
 if(createHash('sha256').update(source).digest('hex')!==sha||!source.includes(anchor)||
    source.indexOf(anchor)!==source.lastIndexOf(anchor))throw Error('window_fixture_source_changed');
 applied=true;
 return {...result,source:source.replace(anchor,'  if(training&&false)for(let i=1;i<=2;i++)')};
}});
const {makeUnifiedServer}=await import('../../server.mjs');
if(!applied)throw Error('window_fixture_not_loaded');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:25,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
