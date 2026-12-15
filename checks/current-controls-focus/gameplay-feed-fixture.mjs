import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';

const app=makeUnifiedServer({dbPath:':memory:',gameplayV2:true});
process.once('SIGTERM',()=>void app.stop().catch(()=>{process.exitCode=1;}));
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
