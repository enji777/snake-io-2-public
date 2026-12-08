import {makeStaging,digest} from '../../staging/render.mjs';
import {randomBytes} from 'node:crypto';
const code=randomBytes(18).toString('hex');
const s=makeStaging({codeHash:digest(code),secure:false,roundOptions:{seconds:18,countdown:1}});
const state=new Map();
const real=s.listeners('request')[0];
s.removeAllListeners('request');
s.on('request',(req,res)=>{
 if(req.url.startsWith('/__qa/')){
  const [, , name,mode]=req.url.split('/');
  const cur=state.get(name)??{};
  if(mode==='thin'||mode==='normal')cur.thin=mode==='thin';
  else {cur.stream?.destroy();cur.mode=mode;}
  state.set(name,cur);
  res.end('ok');return;
 }
 if(req.method!=='GET'||!req.url.endsWith('/stream'))return real(req,res);
 const name=req.headers['x-qa-browser'];
 if(!name)return real(req,res);
 const cur=state.get(name)??{};
 const mode=cur.mode;
 cur.mode=undefined;cur.stream=res;state.set(name,cur);
 res.on('close',()=>{if(cur.stream===res)cur.stream=null;});
 if(mode==='proxy'){
  res.writeHead(404,{'Content-Type':'text/html'});res.end('<p>temporary front-end miss</p>');return;
 }
 if(mode==='stalled'){
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
  res.flushHeaders();
  res.write('event: welcome\ndata: {"seq":0}\n\n');
  return;
 }
 if(mode==='drop'){
  res.destroy();return;
 }
 const write=res.write,prefix='event: snapshot\ndata: ';
 res.write=function(data,...args){
  if(cur.thin&&typeof data==='string'&&data.startsWith(prefix)){
   const snapshot=JSON.parse(data.slice(prefix.length));
   if(snapshot.round?.phase==='active'&&snapshot.tick%4!==0)return true;
  }
  return write.call(this,data,...args);
 };
 return real(req,res);
});
s.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({base:'http://127.0.0.1:'+s.address().port,code})));
process.on('SIGTERM',async()=>{await s.stop()});
