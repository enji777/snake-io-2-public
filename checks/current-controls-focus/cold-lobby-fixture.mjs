import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';

const transportProbe=Buffer.alloc(256*1024,65);
const app=makeUnifiedServer({dbPath:':memory:',handleExtra:undefined});
const handler=app.listeners('request')[0];
app.removeAllListeners('request');
app.on('request',(request,response)=>{
 if(request.method==='GET'&&request.url==='/__qa/cold-load-probe'&&request.socket.remoteAddress==='127.0.0.1'){
  response.writeHead(200,{'Content-Type':'application/octet-stream',
   'Content-Length':transportProbe.length,'Cache-Control':'no-store'});
  return response.end(transportProbe);
 }
 return handler(request,response);
});
let ending;
function stop(){ending??=app.stop();return ending;}
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');
await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
