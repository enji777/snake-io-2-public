import test from 'node:test';
import assert from 'node:assert/strict';
import {makeUiBundle} from '../ui-bundle.mjs';

const graph=[['client.js',"import './model.js';"],['model.js','export const speed=1;'],['style.css','body{color:gray}']];
function probe(bundle,path,method='GET'){
 const out={writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=body;}};
 const handled=bundle.serve({method},out,path);
 return {handled,...out};
}
test('hash is canonical and includes dependency bytes, entry names, and the HTML template',()=>{
 const a=makeUiBundle(graph,{template:'<body>'});
 const b=makeUiBundle(graph.toReversed(),{template:'<body>'});
 const c=makeUiBundle(graph.map(([k,v])=>[k,k==='model.js'?v+' ':v]),{template:'<body>'});
 const d=makeUiBundle(graph,{template:'<body class="new">'});
 assert.equal(a.id,b.id);assert.notEqual(a.id,c.id);assert.notEqual(a.id,d.id);
 assert.equal(new URL('./model.js','http://127.0.0.1'+a.path('client.js')).pathname,a.path('model.js'));
});
test('unknown or changed generation, missing module and non-GET all fail without fallback',()=>{
 const a=makeUiBundle(graph),b=makeUiBundle(graph,{template:'changed'});
 for(const [path,method] of [[a.path('client.js'),'GET'],[b.base+'other.js','GET'],[b.path('client.js'),'POST']]){
  const res=probe(b,path,method);
  assert.equal(res.handled,true);assert.equal(res.status,404);
  assert.equal(res.headers['Cache-Control'],'no-store');
 }
 assert.equal(probe(b,'/api/account/me').handled,false);
 assert.equal(probe(b,'/room/TEST/stream').handled,false);
});
test('exact static bytes, correct type, and subsequent requests are not affected by shared buffers',()=>{
 const src=Buffer.from('application');
 const a=makeUiBundle([['client.js',src],['style.css','body{color:red}']]);
 src.fill(0);
 const js=probe(a,a.path('client.js'));
 assert.equal(js.body.toString(),'application');
 assert.equal(js.headers['Content-Type'],'text/javascript; charset=utf-8');
 js.body.fill(0);
 assert.equal(probe(a,a.path('client.js')).body.toString(),'application');
 assert.equal(probe(a,a.path('style.css')).headers['Content-Type'],'text/css; charset=utf-8');
});
test('bundle accepts only explicit flat JavaScript or CSS assets',()=>{
 assert.throws(()=>makeUiBundle([['home.html','x']]),/invalid_ui_bundle_entry/);
 assert.throws(()=>makeUiBundle([[undefined,'x']]),/invalid_ui_bundle_entry/);
 assert.throws(()=>makeUiBundle([['client.js','x'],['client.js','y']]),/invalid_ui_bundle_entry/);
});

test('pinned stock test graph cannot be combined with gated or compact variants',async()=>{
 const {makeServer}=await import('../server.mjs');
 const {makeUnifiedServer}=await import('../../server.mjs');
 assert.throws(()=>makeServer({localPinnedUi:true,privateSnapshotWireV3:true}),/pinned_ui_requires_owned_stock_server/);
 assert.throws(()=>makeUnifiedServer({localPinnedUi:true,requestGate(){}}),/pinned_ui_requires_owned_stock_server/);
});
