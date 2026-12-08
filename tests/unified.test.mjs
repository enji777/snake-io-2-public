import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {makeUnifiedServer} from '../server.mjs';
test('one entry point serves training, online and account panel/API',async(t)=>{
 const s=makeUnifiedServer();s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>s.stop());
 const base='http://127.0.0.1:'+s.address().port;
 for(const [route,title] of [['/','Змейка.io 2.0'],['/offline','Змейка.io 2.0 — офлайн'],['/online','Змейка.io 2.0 · Онлайн'],['/profile','<html']]){
  const r=await fetch(base+route);assert.equal(r.status,200);assert.ok((await r.text()).includes(title));
 }
 const catalog=await fetch(base+'/api/account/catalog');
 assert.equal(catalog.status,200);assert.ok((await catalog.json()).items.length);
 const r=await fetch(base+'/room',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nick:'Первый'})});
 assert.equal(r.status,201);assert.ok((await r.json()).room);
});
