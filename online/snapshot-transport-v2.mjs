import {readFileSync} from 'node:fs';
import {COMPACT_SNAPSHOT_V2,SNAPSHOT_WIRE_HEADER,encodeSnapshot} from './public/snapshot-wire-v2.js';

import {COMPACT_SNAPSHOT_V3,encodeSnapshot as encodeV3} from './public/snapshot-wire-v3.js';

const EXPERIMENT_CLIENT='/client-compact-v2.js';
const V3_CLIENT='/client-compact-v3.js', V3_CODEC='/snapshot-wire-v3.js';
const OLD_SCRIPT='<script src="/client.js" type="module"></script>';
const NEW_SCRIPT='<script src="'+EXPERIMENT_CLIENT+'" type="module"></script>';
const FALLBACK_MODULE='/snapshot-wire-client-v2.js',CODEC_MODULE='/snapshot-wire-v2.js';
const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const hostPattern=/^(?:127\.0\.0\.1|localhost|\[::1\]):([1-9][0-9]{0,4})$/;
const replaceOnce=(text,oldValue,newValue)=>{
 const start=text.indexOf(oldValue);
 if(start===-1||start!==text.lastIndexOf(oldValue))throw Error('snapshot_lab_source_changed');
 return text.slice(0,start)+newValue+text.slice(start+oldValue.length);
};

// Only for a disposable same-host test. A deliberately reconfigured local
// proxy could strip headers; do not activate or forward this fixture remotely.
export function privateWireRequest(req,enabled){
 if(enabled!==true||req.socket.encrypted||!loopback.has(req.socket.localAddress)||
    !loopback.has(req.socket.remoteAddress))return false;
 const host=req.headers.host, port=typeof host==='string'?hostPattern.exec(host)?.[1]:null;
 if(!port||Number(port)!==req.socket.localPort)return false;
 if(Object.keys(req.headers).some(key=>key==='forwarded'||key==='via'||key==='x-real-ip'||key.startsWith('x-forwarded-')))return false;
 const origin=req.headers.origin,site=req.headers['sec-fetch-site'];
 return (origin===undefined||origin==='http://'+host)&&site!=='cross-site'&&site!=='same-site';
}

export function wantsCompactStream(req,enabled){
 return privateWireRequest(req,enabled)&&req.headers[SNAPSHOT_WIRE_HEADER]===COMPACT_SNAPSHOT_V2;
}

export function offeredSnapshotWire(req,v2,v3,ownedV3=false){
 if((privateWireRequest(req,v3)||ownedV3===true)&&req.headers[SNAPSHOT_WIRE_HEADER]===COMPACT_SNAPSHOT_V3)return COMPACT_SNAPSHOT_V3;
 return wantsCompactStream(req,v2)?COMPACT_SNAPSHOT_V2:null;
}

export function compactLabPage(body,req,url,enabled,v3=false,ownedV3=false){
 const requested=url.searchParams.getAll('wire');
 if(requested.length!==1)return body;
 if(requested[0]===COMPACT_SNAPSHOT_V3&&(privateWireRequest(req,v3)||ownedV3===true))
  return Buffer.from(replaceOnce(String(body),OLD_SCRIPT,NEW_SCRIPT.replace(EXPERIMENT_CLIENT,V3_CLIENT)));
 if(requested[0]===COMPACT_SNAPSHOT_V2&&privateWireRequest(req,enabled))
  return Buffer.from(replaceOnce(String(body),OLD_SCRIPT,NEW_SCRIPT));
 return body;
}

export function makeCompactLabAssets(legacyClient,v2=true,v3=false){
 let variant=String(legacyClient);
 variant=replaceOnce(variant,"const $=id=>document.getElementById(id);",
  "const snapshotWire=createSnapshotWireSelection();\nconst $=id=>document.getElementById(id);");
 variant=replaceOnce(variant,"fetch(endpoint(s,'stream'),{headers:auth(s),signal:my.signal,cache:'no-store'})",
  "fetch(endpoint(s,'stream'),{headers:snapshotWire.streamHeaders(auth(s)),signal:my.signal,cache:'no-store'})");
 variant=replaceOnce(variant,"if(!data)continue;const obj=JSON.parse(data);",
  "if(!data)continue;const obj=event==='snapshot'?snapshotWire.decodeData(data,s.mode):JSON.parse(data);");
 variant=replaceOnce(variant,"recordTrainingWire(obj,s);",
  "recordTrainingWire(obj,s,snapshotWire.receivedKind?.(obj)??'unknown');");
 variant="import {createSnapshotWireSelection} from './snapshot-wire-client-v2.js';\n"+variant;
 const shared=new Map([
  [FALLBACK_MODULE,readFileSync(new URL('./public/snapshot-wire-client-v2.js',import.meta.url))],
  [CODEC_MODULE,readFileSync(new URL('./public/snapshot-wire-v2.js',import.meta.url))],
  [V3_CODEC,readFileSync(new URL('./public/snapshot-wire-v3.js',import.meta.url))]]);
 if(v2)shared.set(EXPERIMENT_CLIENT,Buffer.from(variant));
 if(v3)shared.set(V3_CLIENT,Buffer.from(replaceOnce(variant,'createSnapshotWireSelection();',
  "createSnapshotWireSelection('"+COMPACT_SNAPSHOT_V3+"');")));
 return shared;
}

const sse=json=>'event: snapshot\ndata: '+json+'\n\n';

// One per room broadcast. Lazy computation reuses legacy bytes also when
// v2 cannot represent this full frame, including mixed connection groups.
export function makeSnapshotLines(frame,{encode=encodeSnapshot,serialize=JSON.stringify}={}){
 let legacy,packed,packedV3;
 const ordinary=()=>legacy??=sse(serialize(frame));
 return compact=>{
  if(compact===COMPACT_SNAPSHOT_V3){
   if(packedV3!==undefined)return packedV3;
   const encoded=encodeV3(frame,COMPACT_SNAPSHOT_V3);
   return packedV3=encoded===frame?ordinary():sse(serialize(encoded));
  }
  if(compact!==true&&compact!==COMPACT_SNAPSHOT_V2)return ordinary();
  if(packed!==undefined)return packed;
  const encoded=encode(frame,COMPACT_SNAPSHOT_V2);
  return packed=encoded===frame?ordinary():sse(serialize(encoded));
 };
}
