import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';
import {makeStagingGate,digest} from '../../staging/gate.mjs';
const gate=makeStagingGate({codeHash:digest('synthetic-cutover-fixture-code'),secure:false});
const app=makeUnifiedServer({maxRooms:2,maxPlayers:8,dbPath:':memory:',secureCookies:false,temporaryAccounts:true,
localStaticGzip:process.argv[2]==='on',...gate});
process.once('SIGTERM',()=>void app.stop().catch(()=>{process.exitCode=1;}));
app.listen(0,'127.0.0.1');
await once(app,'listening');
console.log(JSON.stringify({port:app.address().port}));
