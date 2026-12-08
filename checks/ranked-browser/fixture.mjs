import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {makeUnifiedServer} from '../../server.mjs';

const dbPath=process.argv[2];
if(!dbPath)throw Error('Missing isolated test database');
const enabled=process.argv[3]==='enabled';
const print=value=>console.log(JSON.stringify(value));
let clock=100, starts=0, roster=null;
const users=new Set(['RankEligibleMobile','RankEligibleDesktop','RankNinePrior']);
const app=makeUnifiedServer({
 dbPath,roundOptions:{seconds:4,countdown:.36},
 ...(enabled?{localRanked:true,
   rankedReadProfile:async ({id,name})=>users.has(name)?({
    accountId:id,rating:1000,revision:0,eligiblePriorMatches:name==='RankNinePrior'?9:10,allowed:true,
   }):null,
   rankedStart:async handoff=>{
    starts++;
    roster=handoff.players.map(({accountId})=>accountId);
    return {state:'running'};
   },
   rankedNow:()=>clock}:{}),
});
const commands=createInterface({input:process.stdin,crlfDelay:Infinity});
let stopping;
function stop(){
 commands.close();
 return stopping??=app.stop().catch(()=>{process.exitCode=1;});
}
commands.on('line',line=>{
 const match=/^advance ([0-9]{1,6})$/.exec(line);
 if(match){clock+=Number(match[1]);print({clock});}
 else if(line==='count')print({starts,roster});
 else print({error:'invalid_fixture_command'});
});
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');
await once(app,'listening');
print({origin:'http://127.0.0.1:'+app.address().port});
