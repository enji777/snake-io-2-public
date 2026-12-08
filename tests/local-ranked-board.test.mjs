import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeUnifiedServer} from '../server.mjs';

test('local ranked board exposes safe rows to guests, and only the active account can opt in or out',async t=>{
 let alias=null,writes=0;
 const board={
  seasonId:'test-season',
  mine(id){assert.equal(id,1);return {alias};},
  setAlias(id,next){assert.equal(id,1);writes++;alias=next;return {alias};},
  page(season,{offset,limit}){
   assert.equal(season,'test-season');assert.equal(limit,10);assert.ok(offset===0||offset===10);
   return {rows:[{place:offset+1,displayName:offset===0?'Ледяной след':'Дальний берег',
    rating:1114-offset,played:12,updatedAt:null,login:'NeverExposeMe',accountId:99,balance:100}],nextOffset:offset===0?10:null};
  }
 };
 const base={rankedReadProfile:()=>null,rankedStart:()=>null};
 assert.throws(()=>makeUnifiedServer({...base,rankedBoard:board}),/ranked_board_requires_owned_loopback/);
 const server=makeUnifiedServer({...base,localRanked:true,rankedBoard:board});
 t.after(()=>server.stop());
 const listen=once(server,'listening');server.listen(0,'127.0.0.1');await listen;
 const origin='http://127.0.0.1:'+server.address().port;
 const call=async(path,{body,headers={},status=200}={})=>{
  const r=await fetch(origin+path,{method:body===undefined?'GET':'POST',
   headers:{...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'}),...headers},
   body:body===undefined?undefined:JSON.stringify(body)});
  assert.equal(r.status,status,path);return r;
 };
 assert.match(await (await call('/')).text(),/id="ranked-board"/);
 assert.equal((await call('/ranked-board.css')).headers.get('content-type'),'text/css; charset=utf-8');
 await call('/ranked/board',{headers:{Forwarded:'proto=http'},status:404});
 const guest=await (await call('/ranked/board')).json();
 assert.deepEqual(guest,{seasonId:'test-season',rows:[{place:1,displayName:'Ледяной след',
  rating:1114,played:12,updatedAt:null}],nextOffset:10,self:null});
 const page=await (await call('/ranked/board?offset=10')).json();
 assert.equal(page.rows[0].place,11);
 assert.equal(page.nextOffset,null);
 await call('/ranked/board?offset=1&offset=2',{status:400});
 await call('/ranked/board/alias',{body:{displayName:'Гость'},status:401});
 const registered=await call('/api/account/register',{body:{username:'BoardFixture',password:'isolated-board-fixture'},status:201});
 const headers={Cookie:registered.headers.getSetCookie()[0].split(';')[0],'X-Snake-Account-Id':'1'};
 assert.deepEqual((await (await call('/ranked/board',{headers})).json()).self,{accountId:1,displayName:null});
 await call('/ranked/board/alias',{body:{displayName:'Мой псевдоним'},headers:{...headers,'X-Snake-Account-Id':'2'},status:409});
 await call('/ranked/board/alias',{body:{displayName:' '},headers,status:400});
 assert.equal(writes,0);
 assert.deepEqual((await (await call('/ranked/board/alias',{body:{displayName:'Мой псевдоним'},headers})).json()).self,
  {accountId:1,displayName:'Мой псевдоним'});
 assert.equal((await (await call('/ranked/board',{headers})).json()).self.displayName,'Мой псевдоним');
 assert.equal((await (await call('/ranked/board/alias',{body:{displayName:''},headers})).json()).self.displayName,null);
 assert.equal(writes,2);
});
