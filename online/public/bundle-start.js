// Startup for an explicitly pinned page. Relative imports stay in the same
// immutable generation as this entry; no fallback to stable filenames.
const notice=document.getElementById('bundle-load-notice');
function waitForStyle(link){
 if(link.sheet)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const finish=ok=>{
   clearTimeout(deadline);
   link.removeEventListener('load',onLoad);
   link.removeEventListener('error',onError);
   if(ok)resolve();else reject(Error('ui_styles_missing'));
  };
  const onLoad=()=>finish(true),onError=()=>finish(false);
  const deadline=setTimeout(()=>finish(Boolean(link.sheet)),3000);
  link.addEventListener('load',onLoad,{once:true});
  link.addEventListener('error',onError,{once:true});
 });
}
try{
 const expected=[...document.querySelectorAll('link[data-snake-bundle-style]')];
 if(!notice||!expected.length)throw Error('ui_markup_mismatch');
 await Promise.all(expected.map(waitForStyle));
 // The shell cannot start a match on its own. Load it before the game,
 // which can resume an already owned seat during its initialization.
 if(document.documentElement.hasAttribute('data-snake-bundle-shell'))await import('./shell.js');
 await import('./client.js');
 for(const el of document.querySelectorAll('[data-snake-bundle-bound]'))el.inert=false;
 notice.hidden=true;
}catch{
 // Keep controls inert and rely on the page's ordinary explicit reload link.
 if(notice)notice.hidden=false;
}
