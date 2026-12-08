import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClosedPgCompactToken,closedPgCompactRequest} from './closed-pg-compact.mjs';

test('closed PostgreSQL compact requires a sealed capability, gate and canonical same-origin loopback request',()=>{
 const origin=new URL('https://snake.example.test'),gateMarks=new WeakSet();
 const token=makeClosedPgCompactToken(origin,req=>gateMarks.has(req));
 const base={secureCookies:true,publicOrigin:origin.origin,requestGate(){},accounts:{},closedPgCompactToken:token};
 for(const options of [{closedPgCompactToken:{}},{accounts:null},{secureCookies:false},{temporaryAccounts:true},
  {publicOrigin:'https://other.example.test'},{requestGate:undefined}]){
  assert.equal(closedPgCompactRequest({...base,...options}),null);
 }
 const allows=closedPgCompactRequest(base);
 const req={method:'GET',socket:{localAddress:'127.0.0.1',remoteAddress:'127.0.0.1'},
  headers:{host:origin.host,origin:origin.origin,'sec-fetch-site':'same-origin'},
  headersDistinct:{host:[origin.host],origin:[origin.origin],'sec-fetch-site':['same-origin']}};
 assert.equal(allows(req),false);
 gateMarks.add(req);
 assert.equal(allows(req),true);
 req.headersDistinct['x-snake-snapshot']=['deltas8-v3','deltas8-v3'];
 assert.equal(allows(req),false);
 delete req.headersDistinct['x-snake-snapshot'];
 req.headers['sec-fetch-site']='same-site';
 assert.equal(allows(req),false);
 req.headers['sec-fetch-site']='same-origin';
 req.socket.remoteAddress='192.0.2.1';
 assert.equal(allows(req),false);
});
