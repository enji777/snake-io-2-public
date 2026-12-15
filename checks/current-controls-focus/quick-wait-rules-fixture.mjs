import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';
import {makeServer} from '../../online/server.mjs';

const servers=Object.freeze({
 live:makeUnifiedServer({quickBotFillMs:2750,dbPath:':memory:',roundOptions:{seconds:4,countdown:.36}}),
 off:makeServer(),
 guestBot:makeServer({quickBotFillMs:2750})
});
let stopping;
function stop(){return stopping??=Promise.all(Object.values(servers).map(s=>s.stop()))
 .catch(()=>{process.exitCode=1;});}
process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
const origins=Object.fromEntries(await Promise.all(Object.entries(servers).map(async ([name,app])=>{
 app.listen(0,'127.0.0.1');await once(app,'listening');
 return [name,'http://127.0.0.1:'+app.address().port];
})));
console.log(JSON.stringify(origins));
