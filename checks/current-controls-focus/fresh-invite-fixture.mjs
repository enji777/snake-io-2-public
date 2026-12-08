import {once} from 'node:events';
import {makeStaging,digest} from '../../staging/render.mjs';
const app=makeStaging({codeHash:digest('room-list-fixture-code'),secure:false,roundOptions:{seconds:12,countdown:.36}});
let stopping;
function stop(){return stopping??=app.stop().catch(()=>{process.exitCode=1;});}
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');
await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
