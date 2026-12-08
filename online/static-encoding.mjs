import {gzipSync} from 'node:zlib';

// Only explicitly supplied static bytes are eligible. No HTML, personalized
// payloads, or streams enter this cache. Prepare once, never per request.
export function makeStaticEncoder(entries){
 const files=new Map();
 for(const [path,body,type] of entries){
  if(!Buffer.isBuffer(body)||body.length<1024||! /^(text\/javascript|text\/css);/.test(type))continue;
  const gz=gzipSync(body,{level:6});
  if(gz.length<body.length)files.set(path,{identity:body,gzip:gz,type});
 }
 return function serveStaticEncoding(req,res,path){
  const file=files.get(path);
  if(!file||req.method!=='GET'||req.headers.range!==undefined)return false;
  const format=staticEncoding(req.headers['accept-encoding']);
  const vary=String(res.getHeader('Vary')??'');
  if(!vary.split(',').some(v=>['*','accept-encoding'].includes(v.trim().toLowerCase())))
   res.setHeader('Vary',vary?vary+', Accept-Encoding':'Accept-Encoding');
  if(!format){res.writeHead(406,{'Content-Length':0});res.end();return true;}
  const bytes=file[format];
  res.writeHead(200,{'Content-Type':file.type,'Content-Length':bytes.length,
   ...(format==='gzip'?{'Content-Encoding':'gzip'}:{})});
  res.end(bytes);return true;
 };
}

// Explicit exclusions win over wildcard; keep the most conservative
// value for duplicate codings. No header keeps the legacy representation.
export function staticEncoding(header){
 if(typeof header!=='string'||!header.trim())return 'identity';
 const values=new Map();
 for(const part of header.split(',')){
  const [raw,...params]=part.toLowerCase().trim().split(';');
  const coding=raw.trim();
  if(!['gzip','identity','*'].includes(coding))continue;
  const q=params.length===0?1:params.length===1?
   Number(/^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/.exec(params[0])?.[1]??0):0;
  values.set(coding,Math.min(q,values.get(coding)??1));
 }
 const wildcard=values.get('*');
 const gzip=values.get('gzip')??wildcard??0;
 const identity=values.get('identity')??(wildcard===0?0:1);
 return gzip>0&&(gzip>=identity||!values.has('identity'))?'gzip':identity>0?'identity':null;
}
