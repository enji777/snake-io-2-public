import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';

// The game receives inputs normally. Only the successful POST response
// is held; the production SSE transport and movement stay untouched.
const app=makeUnifiedServer({dbPath:':memory:'});
app.prependListener('request',(req,res)=>{
 if(req.method!=='POST'||!/^\/room\/[A-HJ-NP-Z2-9]{6}\/input$/.test(req.url))return;
 const end=res.end;
 res.end=function(...args){
  if(this.statusCode!==200)return end.apply(this,args);
  const timer=setTimeout(()=>{if(!this.destroyed)end.apply(this,args);},2200);
  this.once('close',()=>clearTimeout(timer));
  return this;
 };
});
process.once('SIGTERM',()=>void app.stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
