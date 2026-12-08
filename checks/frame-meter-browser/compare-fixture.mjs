import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {once} from 'node:events';

const root=resolve(process.argv[2]??''),hash=process.argv[3],seed=Number(process.argv[4]);
if(!/^[a-f0-9]{64}$/.test(hash)||!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw Error('fixture_input');
const rng=pathToFileURL(resolve(root,'online/rng.mjs')).href;
const anchor='export const freshRoundSeed=()=>randomBytes(4).readUInt32LE();';
let applied=false;
registerHooks({load(url,ctx,next){
 if(url!==rng)return next(url,ctx);
 const source=readFileSync(new URL(url));
 if(createHash('sha256').update(source).digest('hex')!==hash)throw Error('fixture_rng_bytes');
 const text=source.toString('utf8');
 if(!text.includes(anchor)||text.indexOf(anchor)!==text.lastIndexOf(anchor))throw Error('fixture_rng_anchor');
 applied=true;
 return {format:'module',source:text.replace(anchor,'export const freshRoundSeed=()=>'+seed+';'),shortCircuit:true};
}});
const {makeUnifiedServer}=await import(pathToFileURL(resolve(root,'server.mjs')));
if(!applied)throw Error('fixture_rng_missing');
const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:11,countdown:.36}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
