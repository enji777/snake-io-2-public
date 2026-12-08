import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindLocalAccountExport} from './account-export-ui.mjs';

function fixture(){
 const progress={textContent:''}, field={value:'synthetic only'},button={disabled:false},section={hidden:true};
 const listeners={},docEvents={},frame={isConnected:true};
 const effects={anchors:0,clicks:0,removals:0,created:0,revoked:0};
 const origin='https://local.invalid';
 let ownerTimer,finishBlob;
 const nextBlob=new Promise(yes=>{finishBlob=yes;});
 const blob=new Blob(['{"copy":"synthetic"}'],{type:'application/json'});
 let phase,entered;
 const waitForBlob=new Promise(yes=>{entered=yes;});
 const owner={
  body:{append(){effects.anchors++;}},
  createElement(type){assert.equal(type,'a');return {click(){effects.clicks++},remove(){effects.removals++}}}
 };
 const host={document:owner,location:{origin},
  URL:{createObjectURL(value){assert.equal(value,blob);effects.created++;return 'blob:local-copy';},
   revokeObjectURL(value){assert.equal(value,'blob:local-copy');effects.revoked++;}},
  setTimeout(fn){ownerTimer=fn;}
 };
 const form={elements:{namedItem:()=>field},querySelector:()=>button,addEventListener:(k,fn)=>{listeners[k]=fn}};
 const root={
  defaultView:{top:host,frameElement:frame,location:{origin},addEventListener:(k,fn)=>{docEvents[k]=fn;}},
  getElementById:id=>({
   'account-export':section,'account-export-form':form,'account-export-status':progress
  })[id]
 };
 frame.contentDocument=root;
 const who={accountId:'fixture-account'};
 bindLocalAccountExport({
  root,panelIdentity:()=>who,observeIdentity(){},
  async fetcher(path,options){
   phase=options.signal;
   if(path==='/api/account/export-csrf')return {ok:true,json:async()=>({accountId:who.accountId,csrfToken:'d'.repeat(64)})};
   assert.equal(path,'/api/account/export');
   return {ok:true,headers:new Headers({
    'Content-Length':String(blob.size),'Content-Type':'application/json; charset=utf-8',
    'Content-Disposition':'attachment; filename="snake-account-export-v1.json"'
   }),blob(){entered();return nextBlob;}};
  }
 });
 return {field,button,progress,frame,host,effects,waitForBlob,
  submit:()=>listeners.submit({preventDefault(){}}),finish:()=>finishBlob(blob),
  hide:()=>docEvents.pagehide(),isAborted:()=>phase.aborted,revoke:()=>ownerTimer?.()};
}
test('embedded export downloads through and cleans up in its own top-level document',async()=>{
 const x=fixture(),pending=x.submit();
 await x.waitForBlob;x.finish();await pending;
 assert.equal(x.field.value,'');
 assert.equal(x.progress.textContent,'Файл передан браузеру.');
 assert.deepEqual(x.effects,{anchors:1,clicks:1,removals:1,created:1,revoked:0});
 x.revoke();assert.equal(x.effects.revoked,1);
});
test('embedded export cannot deliver after its document is replaced or hidden',async()=>{
 for(const gone of ['replaced','hidden','cross-origin']){
  const x=fixture(),pending=x.submit();
  await x.waitForBlob;
  if(gone==='hidden'){x.hide();assert.equal(x.isAborted(),true);}
  else if(gone==='replaced')x.frame.contentDocument={};
  else x.host.location={origin:'https://other.invalid'};
  x.finish();await pending;
  assert.equal(x.effects.created,0,gone);
  assert.equal(x.effects.clicks,0,gone);
  assert.equal(x.button.disabled,false);
  assert.equal(x.field.value,'');
 }
});
