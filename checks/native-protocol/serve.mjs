// Disposable compatibility fixture; never points to a separately supplied target.
import {once} from 'node:events';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const HOST='127.0.0.1',root=resolve(process.argv[2]??'.');
const {makeUnifiedServer}=await import(pathToFileURL(resolve(root,'server.mjs')).href);
const app=makeUnifiedServer({dbPath:':memory:',maxRooms:8,roundOptions:{seconds:4,countdown:.36}});
const listening=once(app,'listening');
app.listen(0,HOST);await listening;
console.log(JSON.stringify({origin:'http://'+HOST+':'+app.address().port}));
let closing;
const stop=()=>closing??=app.stop();
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>void stop().catch(()=>{process.exitCode=1;}));
