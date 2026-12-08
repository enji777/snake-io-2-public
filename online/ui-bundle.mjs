import {createHash} from 'node:crypto';

// Content-addressed UI assets only. Unknown generations must never fall
// through to a stable asset path or to a different generation's bytes.
const prefix='/_snake-ui/';
const allowed=/^[a-z][a-z0-9-]{0,62}\.(?:js|css)$/;
const contentType=name=>name.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8';

export function makeUiBundle(entries,{template=''}={}){
 const files=new Map();
 for(const [name,value] of entries){
  if(typeof name!=='string'||!allowed.test(name)||files.has(name)||
     !(typeof value==='string'||Buffer.isBuffer(value)))throw Error('invalid_ui_bundle_entry');
  files.set(name,Buffer.from(value));
 }
 if(!files.size||typeof template!=='string')throw Error('invalid_ui_bundle');
 const hash=createHash('sha256');
 const part=(name,value)=>hash.update(name+'\0'+value.length+'\0').update(value);
 part('template',Buffer.from(template));
 for(const name of [...files.keys()].sort())part(name,files.get(name));
 const id=hash.digest('hex').slice(0,32),base=prefix+id+'/';
 return Object.freeze({
  id,base,
  path(name){
   if(!files.has(name))throw Error('unknown_ui_bundle_asset');
   return base+name;
  },
  serve(req,res,pathname){
   if(typeof pathname!=='string'||!pathname.startsWith(prefix))return false;
   const name=pathname.startsWith(base)?pathname.slice(base.length):'',body=files.get(name);
   if(req.method!=='GET'||!body){
    res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end('Game asset not available. Refresh the game page.');
    return true;
   }
   res.writeHead(200,{'Content-Type':contentType(name),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   res.end(Buffer.from(body));
   return true;
  },
 });
}
