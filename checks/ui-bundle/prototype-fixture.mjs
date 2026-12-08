import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {makeUiBundle} from '../../online/ui-bundle.mjs';

const boot=readFileSync(new URL('../../online/public/bundle-start.js',import.meta.url));
function generation(mark,color){
 return makeUiBundle([
  ['bundle-start.js',boot],
  ['style.css','[data-snake-bundle-bound]{color:'+color+'}'],
  ['state.js','export default '+JSON.stringify(mark)+';'],
  ['client.js',`import state from './state.js';
document.querySelector('#version').textContent=state;
document.querySelector('#play').addEventListener('click',()=>fetch('/room',{method:'POST'}));`],
 ],{template:'prototype-1'});
}
const a=generation('before','red'),b=generation('after','blue');
let selected=b,pivot=null;
function page(ui){
 return '<!doctype html><meta charset="utf-8">'+
 '<link rel="stylesheet" data-snake-bundle-style href="'+ui.path('style.css')+'">'+
 '<script type="module" src="'+ui.path('bundle-start.js')+'"></script>'+
 '<p id="bundle-load-notice">Не загрузилось? <a href="/">Обновить</a></p>'+
 '<main inert data-snake-bundle-bound><span id="version"></span><button id="play">Войти</button></main>';
}
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 if(req.method==='GET'&&['/','/forward','/rollback','/coherent-before'].includes(path)){
  selected=path==='/forward'||path==='/coherent-before'?a:b;
  pivot=path==='/forward'?[a.path('state.js'),b]:
    path==='/rollback'?[b.path('bundle-start.js'),a]:null;
  res.writeHead(200,{
   'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
   'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'"
  });
  return res.end(page(selected));
 }
 if(pivot&&path===pivot[0]){selected=pivot[1];pivot=null;}
 if(selected.serve(req,res,path))return;
 res.writeHead(path==='/room'&&req.method==='POST'?204:404);res.end();
});
process.once('SIGTERM',()=>{server.close();server.closeAllConnections();});
server.listen(0,'127.0.0.1');await once(server,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port}));
