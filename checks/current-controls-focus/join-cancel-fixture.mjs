import {once} from 'node:events';
import {makeServer} from '../../online/server.mjs';
let first=true;
const app=makeServer({maxRooms:1,matchAccounts:{async identity(req){
 if(first){
  first=false;
  const closed=once(req.socket,'close');
  console.log('waiting_identity');
  await closed;
  console.log('closed_request');
 }
 return null;
}}});
let stopping;
const stop=()=>stopping??=app.stop().catch(()=>{process.exitCode=1;});
process.once('SIGTERM',()=>void stop());process.once('SIGINT',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
