// Internal UI fixture only. Nothing here mounts itself or calls an HTTP route.
export function mountRecovery({document,window,getAccountId,issue,redeem}){
 if(!document.documentElement.hasAttribute('data-account-recovery-ui'))return null;
 const el=id=>document.getElementById(id);
 const dialog=el('recovery-dialog'), issueForm=el('recovery-issue'), resetForm=el('recovery-reset');
 const title=el('recovery-title'), help=el('recovery-description'), results=el('recovery-list');
 const formStatus=el('recovery-form-status'), notice=el('recovery-notice'), close=el('recovery-close');
 const issueButton=el('recovery-open-issue'), resetButton=el('recovery-open-reset');
 const validAccount=id=>Number.isSafeInteger(id)&&id>0;
 const unknownIssue='Не удалось подтвердить выдачу. Старый набор мог стать недействительным. Ответ с тем набором уже не появится. Если нужен новый набор, запроси его отдельно.';
 const unknownReset='Не удалось проверить результат. Сначала попробуй войти новым паролем. Не отправляй этот код повторно вслепую.';
 let ctx=null,busy=false;
 const lockForms=()=>{
  for(const form of [issueForm,resetForm]){
   form.setAttribute('aria-busy',String(busy));
   for(const field of form.querySelectorAll('input,button'))field.disabled=busy;
  }
 };
 function clear(){
  issueForm.reset();resetForm.reset();
  issueForm.hidden=resetForm.hidden=results.hidden=true;
  results.replaceChildren();formStatus.textContent='';title.textContent='';help.textContent='';close.textContent='Отмена';
 }
 function finish({restore=true,reason=''}={}){
  const old=ctx;ctx=null;
  clear();
  if(dialog.open)dialog.close();
  if(reason)notice.textContent=reason;
  if(restore&&old){
   const trigger=old.mode==='issue'?issueButton:resetButton;
   const focus=old.mode==='reset'||!validAccount(getAccountId())?
     el('auth').querySelector('[name=username]'):el('logout');
   (trigger.hidden||trigger.disabled||old.returnToLogin?focus:trigger)?.focus();
  }
 }
 function sync(){
  const id=getAccountId();
  if(ctx&&ctx.account!==id)finish({restore:false,reason:'Состояние входа изменилось. Открой восстановление заново.'});
  issueButton.hidden=!validAccount(id);resetButton.hidden=id!==null;
  issueButton.disabled=resetButton.disabled=busy;
  lockForms();
 }
 function open(mode){
  const account=getAccountId();
  if(busy||ctx||document.querySelector('dialog[open]')||(mode==='issue'?!validAccount(account):account!==null))return;
  clear();notice.textContent='';
  ctx={mode,account,returnToLogin:false};
  const form=mode==='issue'?issueForm:resetForm;
  title.textContent=mode==='issue'?'Коды восстановления':'Восстановить пароль';
  help.textContent=mode==='issue'?'Введи текущий пароль. Новый набор заменит все прежние коды.':
    'Введи имя и один неиспользованный код. При смене пароля старые сеансы завершатся. Новый пароль: 12–128 символов и не больше 256 байт.';
  form.hidden=false;dialog.showModal();form.querySelector('input').focus();
 }
 issueButton.onclick=()=>open('issue');resetButton.onclick=()=>open('reset');
 close.onclick=()=>finish({reason:busy&&ctx?(ctx.mode==='issue'?unknownIssue:unknownReset):''});
 dialog.addEventListener('cancel',e=>{e.preventDefault();close.onclick();});
 dialog.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();if(!e.repeat)close.onclick();}});
 dialog.addEventListener('close',()=>{if(!dialog.open&&ctx)close.onclick();});
 const obscure=()=>{if(ctx)finish({restore:false,reason:busy?(ctx.mode==='issue'?unknownIssue:unknownReset):''});};
 window.addEventListener('pagehide',obscure);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')obscure();});
 async function submit(event,mode){
  event.preventDefault();
  const active=ctx;
  if(!active||active.mode!==mode||busy||active.returnToLogin||!results.hidden)return;
  const form=event.currentTarget,data=Object.fromEntries(new FormData(form));
  form.reset();formStatus.textContent='';
  if(mode==='reset'&&data.newPassword!==data.confirmPassword){
    formStatus.textContent='Пароли не совпали. Введи данные ещё раз.';form.querySelector('[name=newPassword]').focus();return;
  }
  let retryInput=false;
  busy=true;sync();
  try{
   const result=mode==='issue'?await issue({currentPassword:data.currentPassword}):
      await redeem({username:data.username,code:data.code,newPassword:data.newPassword});
   if(ctx!==active||getAccountId()!==active.account)return;
   if(mode==='issue'&&result?.status==='issued'){
    const codes=result.codes;
    if(!Array.isArray(codes)||codes.length!==10||new Set(codes).size!==10||
       !Array.from(codes).every(code=>typeof code==='string'&&/^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/.test(code)))throw Error();
    title.textContent='Сохрани коды восстановления';
    help.textContent='Они показаны один раз. Сохрани их в надёжном месте и не отправляй в чат.';
    issueForm.hidden=true;close.textContent='Закрыть список';
    for(const text of codes){
     const li=document.createElement('li'),code=document.createElement('code');
     code.textContent=text;li.append(code);results.append(li);
    }
    results.hidden=false;
    // Focus heading, not the secret list; the codes are not a live region.
    title.focus();
   }else if(mode==='reset'&&result?.status==='changed'){
    active.returnToLogin=true; finish({reason:'Пароль изменён, прежние сеансы завершены. Войди с новым паролем.'});
   }else if(result?.status==='busy'){
    retryInput=true;
    formStatus.textContent='Слишком много попыток. Попробуй позже и введи данные заново.';
   }else if(['invalid','denied'].includes(result?.status)){
    retryInput=true;
    formStatus.textContent=mode==='issue'?'Не удалось выдать коды. Проверь пароль и введи его ещё раз.':
      'Не удалось восстановить пароль. Проверь данные и используй неиспользованный код.';
   }else throw Error();
  }catch{
   if(ctx===active){
    if(mode==='reset'){
     active.returnToLogin=true;
     resetForm.hidden=true;
     close.textContent='Вернуться ко входу';
    }else{
     close.textContent='Закрыть';
    }
    formStatus.textContent=mode==='issue'?unknownIssue:unknownReset;
    close.focus();
   }
  }finally{busy=false;sync();if(retryInput&&ctx===active)form.querySelector('input').focus();}
 }
 issueForm.addEventListener('submit',event=>void submit(event,'issue'));
 resetForm.addEventListener('submit',event=>void submit(event,'reset'));
 sync();
 return {sync};
}
