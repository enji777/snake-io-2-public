const FILE='snake-account-export-v1.json';
const FILE_HEADER='attachment; filename="'+FILE+'"';
const JSON_TYPE='application/json; charset=utf-8';
const MAX_BYTES=32*1024;
const CLEANUP_DELAY=15000;
const HEX64=/^[a-f0-9]{64}$/;
class ExportStatus extends Error {}

export function bindLocalAccountExport({panelIdentity,observeIdentity,root=document,fetcher=fetch}){
 const section=root.getElementById('account-export');
 const form=root.getElementById('account-export-form');
 const field=form.elements.namedItem('currentPassword');
 const button=form.querySelector('button');
 const status=root.getElementById('account-export-status');
 const view=root.defaultView, frame=view.frameElement;
 let active=null;
 const currentDocument=()=>!frame||(frame.isConnected&&frame.contentDocument===root);
 const cancelPending=()=>{
  if(active){active.abort();active=null;}
  field.value='';status.textContent='';button.disabled=false;
 };
 view.addEventListener('pagehide',cancelPending);
 const look=()=>{section.hidden=panelIdentity().accountId===null;};
 const request=(path,signal,options)=>fetcher(path,{cache:'no-store',credentials:'same-origin',redirect:'error',signal,...options});
 observeIdentity(()=>{cancelPending();look();});
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const who=panelIdentity();
  if(active||who.accountId===null||!currentDocument())return;
  const controller=new AbortController();
  const signal=controller.signal;
  let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},15000);
  const same=()=>!signal.aborted&&panelIdentity()===who&&active===controller&&currentDocument();
  active=controller;button.disabled=true;status.textContent='Готовлю файл…';
  let password=field.value;
  field.value='';
  try{
   const proof=await request('/api/account/export-csrf',signal);
   if(!same())return;
   if(!proof.ok)throw new ExportStatus(proof.status===401?'Войди снова, чтобы скачать данные.':'Не удалось подготовить выгрузку.');
   const grant=await proof.json();
   if(!same())return;
   if(grant?.accountId!==who.accountId||typeof grant.csrfToken!=='string'||!HEX64.test(grant.csrfToken)){
    throw new ExportStatus('Аккаунт изменился. Обнови профиль и попробуй снова.');
   }
   const pending=request('/api/account/export',signal,{method:'POST',
    headers:{'Content-Type':'application/json','X-Snake-Export-CSRF':grant.csrfToken},
    body:JSON.stringify({currentPassword:password})});
   password='';
   const response=await pending;
   if(!same())return;
   if(!response.ok){
    if(response.status===401)throw new ExportStatus('Не получилось подтвердить пароль или сеанс. Введи пароль заново.');
    if(response.status===429)throw new ExportStatus('Слишком много попыток. Попробуй позже.');
    throw new ExportStatus('Не удалось скачать данные. Попробуй ещё раз.');
   }
   const size=Number(response.headers.get('Content-Length'));
   if(!Number.isSafeInteger(size)||size<=0||size>MAX_BYTES||
      response.headers.get('Content-Type')!==JSON_TYPE||response.headers.get('Content-Disposition')!==FILE_HEADER){
    throw new ExportStatus('Сервер не подтвердил формат файла.');
   }
   const blob=await response.blob();
   if(!same())return;
   if(blob.size!==size)throw new ExportStatus('Загрузка прервалась. Попробуй ещё раз.');
   // A same-origin embedded profile can use the main document for its
   // download without allowing blob frames in the game's page policy.
   const host=view.top;
   if(host.location.origin!==view.location.origin||!same())return;
   const owner=host.document, link=owner.createElement('a');
   const address=host.URL.createObjectURL(blob);
   link.href=address;link.download=FILE;link.hidden=true;
   try{owner.body.append(link);link.click();status.textContent='Файл передан браузеру.';}
   finally{link.remove();host.setTimeout(()=>host.URL.revokeObjectURL(address),CLEANUP_DELAY);}
  }catch(error){
   if(active===controller&&!controller.signal.aborted)status.textContent=error instanceof ExportStatus?error.message:'Не удалось скачать данные. Попробуй ещё раз.';
  }finally{
   password='';
   clearTimeout(timer);
   if(active===controller){active=null;button.disabled=false;if(timedOut)status.textContent='Сервер не ответил вовремя. Попробуй ещё раз.';}
  }
 });
 look();
}
