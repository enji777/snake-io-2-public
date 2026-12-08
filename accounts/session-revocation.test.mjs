import test from 'node:test';
import assert from 'node:assert/strict';
import {checkLogoutAllCsrf,checkLogoutAllOrigin,logoutAllCsrf,logoutAllOrigin} from './session-revocation.mjs';
const a='a'.repeat(64),b='b'.repeat(64),origin='https://snake.example';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
test('logout-all opt-in requires exact configured safe origin',()=>{
 assert.equal(logoutAllOrigin(false,undefined,false),null);
 assert.equal(logoutAllOrigin(true,origin,true),origin);
 assert.equal(logoutAllOrigin(true,'http://127.0.0.1:8123',false),'http://127.0.0.1:8123');
 for(const [value,secure] of [[undefined,false],[origin,false],[origin+'/',true],['http://snake.example',false],['http://127.0.0.1',true],['null',true]])
  assert.throws(()=>logoutAllOrigin(true,value,secure),/logout_all_explicit_origin_required/);
 assert.doesNotThrow(()=>checkLogoutAllOrigin({headers:{}},origin,false,fail));
 assert.doesNotThrow(()=>checkLogoutAllOrigin({headers:{origin,'sec-fetch-site':'same-origin'}},origin,true,fail));
 for(const headers of [{},{origin:'https://other.example'},{origin,'sec-fetch-site':'cross-site'},{origin,'sec-fetch-site':'same-site'}])
  assert.throws(()=>checkLogoutAllOrigin({headers},origin,true,fail),{status:403,message:'origin_rejected'});
});
test('session-bound logout-all CSRF proof requires exact non-bearer value',()=>{
 const proof=logoutAllCsrf(a);
 assert.match(proof,/^[0-9a-f]{64}$/);
 assert.notEqual(proof,a);
 assert.notEqual(proof,logoutAllCsrf(b));
 assert.doesNotThrow(()=>checkLogoutAllCsrf({headers:{'x-csrf-token':proof}},a,fail));
 for(const wrong of [undefined,a,proof+'\n',logoutAllCsrf(b),[proof,proof]])
  assert.throws(()=>checkLogoutAllCsrf({headers:{'x-csrf-token':wrong}},a,fail),{status:403,message:'csrf_rejected'});
});
