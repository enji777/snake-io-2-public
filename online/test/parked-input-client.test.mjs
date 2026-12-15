import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');

test('network send discards parked or retired turns but keeps a connected boost release',async()=>{
 const requests=[],offers=[],seat={},sandbox={
  online:true,session:seat,controlEpoch:0,rotationEpoch:0,controlContext:new WeakMap(),navigator:{onLine:true},
  steeringSource:null,positionalControl:source=>source==='touch'||source==='pen',snapshot:null,authoritativeAim:()=>0,
  queue:{offer:p=>offers.push(p)},active:true,roundPlaying:()=>true,angle:0,seq:0,boosting:false,lesson:null,
  endpoint:()=>'/loopback-only',auth:()=>({}),inputSent:new Map(),
  performance:{now:()=>1},scopedRequestAbort:()=>({signal:null,clear(){}}),clearTimeout(){},
  fetch:async(_url,settings)=>{requests.push(JSON.parse(settings.body));return {ok:true};},
  makeControlQueue({send}){sandbox.transmit=send;return {};},
  $:()=>({setAttribute(){}}),
 };
 sandbox.gameInputPageActive=()=>sandbox.active;
 const core=source.slice(source.indexOf('function sendControl('),source.indexOf('// Only these short requests'));
 const queue=source.slice(source.indexOf('function queueFor('),source.indexOf('  offer:controlQueue.offer'));
 assert.ok(core&&queue);
 const api=runInNewContext(core+queue+'};}\nqueueFor(session);({sendControl,setBoost})',sandbox);
 api.sendControl();assert.equal(offers.length,1);
 sandbox.active=false;sandbox.controlEpoch++;
 assert.equal(await sandbox.transmit(offers[0]),true);
 sandbox.active=true;assert.equal(await sandbox.transmit(offers[0]),true);
 sandbox.active=false;api.sendControl();assert.equal(offers.length,1);
 assert.deepEqual(requests,[]);
 sandbox.boosting=true;api.setBoost(false);
 assert.equal(offers.length,2);
 sandbox.controlEpoch++; // a second parked cleanup must not swallow a release
 assert.equal(await sandbox.transmit(offers[1]),true);
 assert.deepEqual(requests,[{seq:2,angle:0,boost:false}]);
 sandbox.boosting=true;sandbox.navigator.onLine=false;api.setBoost(false);
 assert.equal(offers.length,2,'offline does not attempt a POST');
 sandbox.navigator.onLine=true;sandbox.active=true;api.sendControl();
 assert.equal(await sandbox.transmit(offers[2]),true);
 assert.deepEqual(requests[1],{seq:3,angle:0,boost:false});
 sandbox.steeringSource='touch';sandbox.angle=1;
 api.sendControl();sandbox.rotationEpoch++;
 assert.equal(await sandbox.transmit(offers[3]),true);
 assert.equal(requests.length,2,'a queued touch heading is dropped after rotation');
 api.setBoost(true);sandbox.rotationEpoch++;
 assert.equal(await sandbox.transmit(offers[4]),true);
 assert.deepEqual(requests[2],{seq:5,angle:0,boost:true},'an independent boost edge uses the previously sent heading');

});
