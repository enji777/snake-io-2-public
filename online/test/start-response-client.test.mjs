import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const client=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');

function fixture(){
 const initial={number:1,phase:'finished',host:'a'};
 const scope={startProblem:null,session:{id:'a'},gameStatusText:'В сети',connected:true};
 scope.state=txt=>{scope.gameStatusText=txt;};
 scope.roomActionsConnected=()=>scope.connected;
 scope.reportRoomAction=(_,message)=>scope.state(message);
 const start=client.indexOf('function isSameStartState(');
 const end=client.indexOf('function endRoomAction(',start);
 assert.ok(start>=0&&end>start);
 const api=runInNewContext(client.slice(start,end)+';({isSameStartState,clearStartProblem,syncStartProblem,reportStartProblem})',scope);
 const attempt={...initial,seat:scope.session};
 return {scope,initial,attempt,...api};
}

test('start feedback remains scoped to the current accepted lobby or final',()=>{
 for(const next of [{phase:'countdown'},{number:2},{host:'b'}]){
  const x=fixture();
  x.reportStartProblem({},x.attempt,'Не удалось начать раунд.');
  x.syncStartProblem({...x.initial,leftMs:3000});
  assert.equal(x.scope.gameStatusText,'Не удалось начать раунд.');
  assert.equal(x.isSameStartState(x.attempt,x.initial),true);
  assert.equal(x.isSameStartState(x.attempt,{...x.initial,...next}),false);
  x.syncStartProblem({...x.initial,...next});
  assert.equal(x.scope.gameStatusText,'В сети');
  assert.equal(x.scope.startProblem,null);
 }
});

test('obsolete start feedback cannot clear a newer status or belong to a different seat',()=>{
 for(const connected of [true,false]){
  const x=fixture();
  x.reportStartProblem({},x.attempt,'Не удалось начать раунд.');
  x.scope.session={id:'a'};
  x.scope.connected=connected;
  x.scope.state('Переподключаюсь…');
  assert.equal(x.isSameStartState(x.attempt,x.initial),false);
  x.syncStartProblem(x.initial);
  assert.equal(x.scope.gameStatusText,'Переподключаюсь…');
  assert.equal(x.scope.startProblem,null);
 }
});
