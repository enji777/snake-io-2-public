import assert from 'node:assert/strict';
import {test} from 'node:test';
import {once} from 'node:events';
import {request} from 'node:http';
import {gunzipSync} from 'node:zlib';
import {staticEncoding} from '../static-encoding.mjs';
import {makeUnifiedServer} from '../../server.mjs';
import {makeStagingGate,digest} from '../../staging/gate.mjs';

test('static encoding honors gzip preference and exclusions',()=>{
 for(const [accept,encoding] of [
  [undefined,'identity'],['','identity'],['br, GZIP','gzip'],['gzip;q=0','identity'],
  ['gzip;q=0, *;q=1','identity'],['*;q=0','__unsupported'],['*;q=0, identity;q=1','identity'],
  ['gzip;q=0.1, identity;q=0.9','identity'],['gzip;q=0.8, identity;q=0.1','gzip'],
  ['gzip;q=0.8, gzip;q=0, identity;q=0','__unsupported'],['gzip;q=2','identity'],
  ['gzip;q=0.1, identity;q=0','gzip']
 ]) assert.equal(staticEncoding(accept)??'__unsupported',encoding,accept);
});

async function fetchRaw(server,path,headers={},method='GET',body){
 return new Promise((ok,no)=>{
  const req=request({host:'127.0.0.1',port:server.address().port,path,method,headers},res=>{
   const chunks=[];res.on('data',v=>chunks.push(v));res.on('end',()=>ok({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));
  });
  req.on('error',no);req.end(body);
 });
}
test('opt-in loopback gzip serves same static bytes after the gate; default and dynamic paths unchanged',async()=>{
 for(const localStaticGzip of [false,true]){
  const gate=makeStagingGate({codeHash:digest('local-gzip-test-only'),secure:false});
  const app=makeUnifiedServer({dbPath:':memory:',temporaryAccounts:true,localStaticGzip,...gate});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  try{
   const anonymous=await fetchRaw(app,'/client.js',{'Accept-Encoding':'gzip'});
   assert.equal(anonymous.status,401);
   assert.equal(anonymous.headers['content-encoding'],undefined);
   const grant=await fetchRaw(app,'/access',{'Content-Type':'application/x-www-form-urlencoded'},'POST','code=local-gzip-test-only');
   assert.equal(grant.status,303);
   const cookie=grant.headers['set-cookie'][0].split(';',1)[0];
   for(const path of ['/client.js','/style.css','/shell.js','/shell.css']){
    const raw=await fetchRaw(app,path,{cookie,'Accept-Encoding':'gzip;q=0'});
    const encoded=await fetchRaw(app,path,{cookie,'Accept-Encoding':'gzip'});
    assert.equal(raw.status,200);assert.equal(encoded.status,200);
    assert.equal(raw.headers['content-encoding'],undefined);
    assert.equal(encoded.headers['content-encoding'],localStaticGzip?'gzip':undefined);
    assert.equal(encoded.headers['cache-control'],'no-store');
    assert.equal(encoded.headers['content-security-policy'],raw.headers['content-security-policy']);
    if(localStaticGzip){
     assert.equal(raw.headers.vary,'Accept-Encoding');assert.equal(encoded.headers.vary,'Accept-Encoding');
     assert.equal(encoded.bytes.length,Number(encoded.headers['content-length']));
     assert(encoded.bytes.length<raw.bytes.length);
     assert.deepEqual(gunzipSync(encoded.bytes),raw.bytes);
    }else assert.deepEqual(encoded.bytes,raw.bytes);
   }
   for(const path of ['/','/profile','/health','/rooms']){
    const r=await fetchRaw(app,path,{cookie,'Accept-Encoding':'gzip'});
    assert.equal(r.status,200,path);
    assert.equal(r.headers['content-encoding'],undefined,path);
   }
   if(localStaticGzip){
    const r=await fetchRaw(app,'/client.js',{cookie,'Accept-Encoding':'gzip;q=0, identity;q=0'});
    assert.equal(r.status,406); assert.equal(r.bytes.length,0);
   }
  }finally{await app.stop();}
 }
});
