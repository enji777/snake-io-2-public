import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {CATALOG,skinFor} from '../online/public/skins.js';
import {CATALOG as postgresCatalog} from './http-shared.mjs';
import {makeUnifiedServer} from '../server.mjs';

test('six server-owned colours share one cosmetic catalog; the defaults remain stable',()=>{
 assert.equal(CATALOG,postgresCatalog);
 assert.equal(CATALOG.length,12);assert.equal(new Set(CATALOG.map(x=>x.color)).size,12);
 assert.deepEqual(CATALOG.slice(6).map(x=>[x.id,x.price]),[['lime',80],['copper',110],['cobalt',120],['ruby',130],['amethyst',140],['snow',160]]);
 assert.deepEqual(CATALOG.slice(0,3).map(x=>[x.id,x.price]),[['mint',60],['sunset',100],['nebula',150]]);
 assert.equal(skinFor(null),null);
 for(const skin of CATALOG){
  assert.match(skin.color,/^#[a-f0-9]{6}$/u);
  assert.deepEqual(Object.keys(skinFor(skin.id)),['name','color','price']);
 }
});

test('one new skin requires ownership and server pricing, without affecting guest appearance',async t=>{
 const server=makeUnifiedServer();server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.stop());
 const base='http://127.0.0.1:'+server.address().port;
 const call=(path,body,cookie)=>fetch(base+path,{method:body?'POST':'GET',headers:{...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:body&&JSON.stringify(body)});
 assert.deepEqual((await (await call('/api/account/catalog')).json()).items,CATALOG);
 const account=await call('/api/account/register',{username:'Skin_QA',password:'only-a-test-password'});
 const cookie=account.headers.get('set-cookie').split(';',1)[0];await account.arrayBuffer();
 const unowned=await call('/api/account/equip',{itemId:'lagoon'},cookie);
 assert.equal(unowned.status,409);await unowned.arrayBuffer();
 const body={itemId:'lagoon',requestId:'same-qa-operation-01',price:1};
 for(let i=0;i<2;i++){
  const result=await call('/api/account/buy',body,cookie);
  assert.equal(result.status,200);assert.equal((await result.json()).balance,30);
 }
 const equipped=await call('/api/account/equip',{itemId:'lagoon'},cookie);
 assert.equal((await equipped.json()).equipped,'lagoon');
 const guest=await call('/room',{mode:'sandbox',skin:'lagoon'});assert.equal(guest.status,201);
 const g=await guest.json();
 const res=await fetch(base+'/room/'+g.room+'/stream',{headers:{authorization:'Bearer '+g.token},signal:AbortSignal.timeout(3000)});
 const reader=res.body.getReader(),dec=new TextDecoder();let q='';
 try{
  while(!q.split('event: snapshot\ndata: ')[1]?.includes('\n\n')){
   const {value,done}=await reader.read();assert.equal(done,false);q+=dec.decode(value,{stream:true});
  }
  const f=JSON.parse(q.split('event: snapshot\ndata: ')[1].split('\n\n')[0]);assert.equal(f.players[0].skin,undefined);assert.notEqual(f.players[0].color,skinFor('lagoon').color);
 }finally{await reader.cancel();}
});
