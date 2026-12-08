import {readFileSync} from 'node:fs';
import {makeUiBundle} from './ui-bundle.mjs';

// Explicit stock game allowlist. Profile, Classic, private compact codecs,
// admission, and streams are outside this static graph.
const stock=['style.css','client.js','bundle-start.js','motion.js','visual.js','recovery.js',
 'skins.js','peer-timeline.js','audio.js','audio-events.js','training-lesson.js'];
const shellFiles=['shell.css','shell.js'];

export function ownsLocalUiRequest(req){
 return req.socket?.localAddress==='127.0.0.1'&&req.socket.remoteAddress==='127.0.0.1';
}
function once(html,from,to){
 const at=html.indexOf(from);
 if(at<0||at!==html.lastIndexOf(from))throw Error('pinned_ui_template_mismatch');
 return html.slice(0,at)+to+html.slice(at+from.length);
}
export function makePinnedStockUi(source,{shell=false}={}){
 const template=String(source);
 const entries=stock.map(name=>[name,readFileSync(new URL('./public/'+name,import.meta.url))]);
 if(shell)for(const name of shellFiles)entries.push([name,readFileSync(new URL('../unified/'+name,import.meta.url))]);
 // Hash the *rendered* markup with a fixed placeholder in place of
 // its self-reference. A server-owned HTML change must move the generation
 // even when its source template and every JS/CSS file are unchanged.
 const placeholder='__SNAKE_UI_GENERATION_BASE__/';
 if(template.includes(placeholder))throw Error('pinned_ui_template_mismatch');
 const route=name=>placeholder+name;
 let html=once(template,'<link rel="stylesheet" href="/style.css">',
   '<link rel="stylesheet" data-snake-bundle-style href="'+route('style.css')+'">');
 html=once(html,'<script src="/client.js" type="module"></script>',
   '<script src="'+route('bundle-start.js')+'" type="module"></script>');
 if(shell){
  html=once(html,'<html lang="ru">','<html lang="ru" data-snake-bundle-shell>');
  html=once(html,'<link rel="stylesheet" href="/shell.css">',
    '<link rel="stylesheet" data-snake-bundle-style href="'+route('shell.css')+'">');
  html=once(html,'<script src="/shell.js" type="module"></script>','');
 }
 html=once(html,'<main>','<p id="bundle-load-notice" role="status">Если игра не загрузилась, <a href="">обнови страницу</a>. Если матч уже идёт, он не ставится на паузу.</p>'+
    '<main inert data-snake-bundle-bound>');
 const bundle=makeUiBundle(entries,{template:html});
 return Object.freeze({html:html.replaceAll(placeholder,bundle.base),id:bundle.id,serve:bundle.serve});
}
