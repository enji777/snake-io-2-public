const el=id=>document.getElementById(id);
const select=el('event'), dialog=el('dialog'), prepare=el('prepare'), accept=el('approve'), cancel=el('cancel'),
 lookup=el('lookup'), heading=el('outcome'), form=el('signin');
let permit=null, preparing=false, confirming=false, reading=false, complete=false;
const request=(path,data)=>fetch(path,data===undefined?{cache:'no-store'}:{
 method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(data)
});
const tuple=()=>{
 const [event,generation]=select.value.split(':');
 return {event,generation:Number(generation)};
};
const same=(a,b)=>a?.event===b.event&&a?.generation===b.generation;
const report=message=>{
 el('result').hidden=false;el('status').textContent=message;
 heading.focus();
};
form.addEventListener('submit',async e=>{
 e.preventDefault();
 const button=el('signin-button');if(button.disabled)return;
 button.disabled=true;
 const field=el('code'),code=field.value;field.value='';
 try{
  const result=await request('/fixture/session',{code});
  if(!result.ok)throw Error();
  const {scopes}=await result.json();
  if(!Array.isArray(scopes))throw Error();
  prepare.hidden=!scopes.includes('retry:prepare')||!scopes.includes('retry:confirm');
  lookup.hidden=!scopes.includes('retry:read');
  el('workflow').hidden=false;form.hidden=true;
  el('login-status').textContent='Локальный тестовый доступ подтверждён.';
  select.focus();
 }catch{el('login-status').textContent='Не удалось подтвердить тестовый код.';}
 finally{button.disabled=false;}
});
select.addEventListener('change',()=>{
 if(preparing||confirming||reading||dialog.open)return;
 complete=false;prepare.disabled=false;el('result').hidden=true;
});
prepare.addEventListener('click',async ()=>{
 if(preparing||confirming||complete||dialog.open)return;
 const expected=tuple();
 preparing=true;select.disabled=true;prepare.disabled=true;
 try{
  const response=await request('/fixture/intent',expected);
  if(!response.ok)throw Error();
  const data=await response.json();
  if(!same(data,expected)||!same(expected,tuple())||typeof data.nonce!=='string'||!Number.isSafeInteger(data.expiresAt))throw Error();
  permit=data;
  el('tuple').textContent=select.selectedOptions[0].textContent;
  el('working').textContent='';accept.disabled=cancel.disabled=false;
  dialog.showModal();
 }catch{
  select.disabled=false;
  report('Подготовка не подтверждена. Действие не отправлено.');
 }finally{preparing=false;prepare.disabled=complete;}
});
cancel.addEventListener('click',()=>{if(!confirming)dialog.close();});
dialog.addEventListener('cancel',e=>{if(confirming)e.preventDefault();});
dialog.addEventListener('close',()=>{
 if(dialog.open)return;
 permit=null;select.disabled=false;
 if(!complete)prepare.focus();
});
el('confirm').addEventListener('submit',async e=>{
 e.preventDefault();
 if(!dialog.open||confirming||complete||!permit||!same(permit,tuple()))return;
 const {event,generation,nonce,expiresAt}=permit;
 confirming=true;complete=true;accept.disabled=cancel.disabled=prepare.disabled=true;
 el('working').textContent='Проверяю подтверждение…';el('working').focus();
 let message;
 try{
  if(Date.now()>=expiresAt){message='Срок подтверждения истёк. Действие не отправлено.';}
  else{
   const status=await request('/fixture/confirm',{event,generation,nonce});
   const data=await status.json();
   if(status.ok&&same(data,{event,generation})&&data.state==='accepted')
    message='Действие подтверждено в макете. Награда не начислялась.';
   else if(status.status===409&&data.error==='fixture_intent_expired')
    message='Срок подтверждения истёк. Изменений нет.';
   else if(status.status===409&&data.error==='fixture_confirmation_exists')
    message='У записи уже есть подтверждение. Новое не создано.';
   else message='Действие не подтверждено. Не отправляй его повторно.';
  }
 }catch{message='Ответ потерян или недоступен. Проверь принятое решение; не повторяй действие вслепую.';}
 finally{confirming=false;dialog.close();report(message);}
});
lookup.addEventListener('click',async ()=>{
 if(reading)return;
 reading=true;select.disabled=true;lookup.disabled=true;
 try{
  const expected=tuple(),params=new URLSearchParams(expected);
  const response=await request('/fixture/acceptance?'+params),data=await response.json();
  if(!response.ok||!same(data,expected))throw Error();
  report(data.state==='accepted'?'Найдено подтверждение выбранной записи. Награда не начислялась.':'Для выбранной записи подтверждение не найдено.');
 }catch{report('Состояние подтверждения неизвестно.');}
 finally{reading=false;lookup.disabled=false;select.disabled=false;}
});
