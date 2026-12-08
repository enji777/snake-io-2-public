const el=id=>document.getElementById(id);
const form=el('signin'), select=el('event'), dialog=el('dialog'), prepare=el('prepare'), approve=el('approve'), lookup=el('lookup');
let ticket=null,last=null,busy=false;
const call=async(path,data)=>{
 const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(data)});
 const body=await r.json();return {ok:r.ok,...body};
};
const target=()=>{const [matchId,generation]=select.value.split(':');return {matchId,generation:Number(generation)};};
const report=message=>{
 el('result').hidden=false;el('status').textContent=message;
 el('outcome').focus();
};
form.addEventListener('submit',async e=>{
 e.preventDefault();if(busy)return;busy=true;
 const field=el('code'),code=field.value;field.value='';
 try{
  const result=await call('/fixture/session',{code});
  if(!result.ok)throw Error();
  prepare.hidden=!result.scopes.includes('reward.retry.prepare');
  lookup.hidden=!result.scopes.includes('reward.retry.readback');
  lookup.disabled=true;
  el('workflow').hidden=false;form.hidden=true;select.focus();
 }catch{el('login-status').textContent='Код не принят.';}
 finally{busy=false;}
});
prepare.addEventListener('click',async ()=>{
 if(busy||dialog.open)return;busy=true;
 try{
  const selected=target(),r=await call('/fixture/intent',selected);
  if(r.state!=='prepared')throw Error();
  ticket={...selected,intent:r.intent};el('tuple').textContent=select.selectedOptions[0].textContent;
  select.disabled=true;el('working').textContent='';dialog.showModal();
 }catch{report('Подготовка не подтверждена.');}
 finally{busy=false;}
});
async function cancel(){
 if(busy||!dialog.open||!ticket)return;busy=true;
 try{
  const result=await call('/fixture/cancel',ticket);
  if(result.state!=='cancelled'){el('working').textContent='Отмена не подтверждена.';return;}
  ticket=null;dialog.close();select.disabled=false;prepare.focus();
 }catch{el('working').textContent='Отмена не подтверждена.';}
 finally{busy=false;}
}
el('cancel').addEventListener('click',cancel);
dialog.addEventListener('cancel',e=>{e.preventDefault();void cancel();});
el('confirm').addEventListener('submit',async e=>{
 e.preventDefault();if(!dialog.open||busy||!ticket)return;
 const active=ticket;ticket=null;last=active;busy=true;
 el('working').textContent='Проверяю подтверждение…';
 approve.disabled=true;
 try{
  const r=await call('/fixture/confirm',{...active,confirmed:true});
  if(r.state==='queued')report('Запись принята в очередь. Это ещё не начисление.');
  else if(r.state==='refused'||r.state==='expired')report('Запись не принята.');
  else report('Решение неизвестно. Проверь его отдельно, не отправляй заново.');
 }catch{report('Решение неизвестно. Проверь его отдельно, не отправляй заново.');}
 finally{busy=false;approve.disabled=false;dialog.close();el('outcome').focus();select.disabled=false;lookup.disabled=false;}
});
lookup.addEventListener('click',async ()=>{
 if(busy||!last)return;busy=true;lookup.disabled=true;
 try{
  const r=await call('/fixture/decision',last);
  report(r.state==='queued'?'Запись принята в очередь. Это ещё не начисление.':'Решение пока неизвестно.');
 }catch{report('Решение пока неизвестно.');}
 finally{busy=false;lookup.disabled=false;}
});
