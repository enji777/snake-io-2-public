import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';

const dbPath=process.argv[2];
if(!dbPath)throw Error('Missing isolated test database');
const localClanCupPlay=process.argv[3]!=='disabled';
const app=makeUnifiedServer({dbPath,localClans:true,localClanScrimmage:true,
  localClanTeamPlay:true,localClanTeamHistory:true,localClanCup:true,
  localClanCupConsent:true,localClanCupPlay,localClanCupReplay:localClanCupPlay});
let stopping;
function stop(){return stopping??=app.stop().catch(()=>{process.exitCode=1;});}
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
const ready=once(app,'listening');
app.listen(0,'127.0.0.1');
await ready;
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
