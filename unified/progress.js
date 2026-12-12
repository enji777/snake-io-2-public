const $=id=>document.getElementById(id);
const errors={
  quest_incomplete:'Задание ещё не выполнено.',
  display_name_taken:'Это имя уже занято.',
  invalid_display_name:'Такое имя нельзя: 3–16 символов, буквы, цифры, пробел, _ . - и без мата.',
  balance_limit:'Достигнут предел баланса.',
  try_later:'Слишком часто. Попробуй через минуту.',
};
let busy=false,accountId=null,parked=false,parkedNameDraft=null,lastServerName='';

async function api(path,body,signal){
  const response=await fetch(path,body===undefined?{cache:'no-store',credentials:'same-origin',signal}:{
    method:'POST',credentials:'same-origin',signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(accountId)},body:JSON.stringify(body)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(data.error||String(response.status));error.status=response.status;throw error;}
  return data;
}

function render(p){
  accountId=p.accountId;
  $('login').hidden=true;$('content').hidden=parked;
  $('level').textContent=p.level;
  $('balance').textContent=p.balance;
  const span=p.nextLevelXp-p.levelXp,done=p.xp-p.levelXp;
  $('bar').style.width=Math.max(0,Math.min(100,done/span*100))+'%';
  $('xp').textContent=`${p.xp} опыта · до уровня ${p.level+1}: ${p.nextLevelXp-p.xp}`;
  const daily=$('daily');
  daily.disabled=p.daily.claimed;
  daily.textContent=p.daily.claimed?'Получено':`+${p.daily.coins} монет`;
  $('daily-note').textContent=p.daily.claimed?'Приходи завтра за новой.':'Раз в сутки, просто за то, что зашёл.';
  const list=$('quests');list.replaceChildren();
  const rows=new Map();
  for(const q of p.quests){
    const li=document.createElement('li');li.tabIndex=-1;rows.set(q.id,li);
    const row=document.createElement('div');row.className='row';
    const title=document.createElement('div');title.textContent=q.title;
    const button=document.createElement('button');button.type='button';button.dataset.progressQuest=q.id;
    button.disabled=q.claimed||!q.done;
    button.textContent=q.claimed?'Получено':`+${q.coins}`;
    if(!q.claimed&&q.done)button.addEventListener('click',()=>act(
      signal=>api('/api/account/quests/claim',{questId:q.id},signal),$('msg'),button));
    row.append(title,button);
    const bar=document.createElement('div');bar.className='bar';
    const fill=document.createElement('i');fill.style.width=(q.progress/q.goal*100)+'%';bar.append(fill);
    const note=document.createElement('div');note.className='muted';note.textContent=`${q.progress} / ${q.goal}`;
    li.append(row,bar,note);list.append(li);
  }
  lastServerName=p.displayName??'';
  if(document.activeElement!==$('name'))$('name').value=lastServerName;
  return rows;
}

function showAccountBoundary(signedOut,moveFocus){
  accountId=null;needsRefresh=true;parkedNameDraft=null;$('name').value='';
  const message=$('msg'),reopen=$('progress-reopen'),login=$('login');
  $('content').hidden=true;
  login.hidden=!signedOut;
  if(retry)retry.hidden=true;
  if(reopen)reopen.hidden=signedOut;
  message.textContent=signedOut?'Сеанс закончился. Войди снова, чтобы продолжить.':
    'Аккаунт изменился. Открой прогресс заново, чтобы продолжить.';
  if(moveFocus&&!document.hidden)(signedOut?login.querySelector('a'):reopen??$('progress-title'))?.focus({preventScroll:true});
}

function markProgressWrite(value){
  const content=$('content');
  if(value)content.setAttribute('aria-busy','true');
  else content.removeAttribute('aria-busy');
  for(const button of content.querySelectorAll('#daily,#name-save,[data-progress-quest]')){
    if(value&&!button.disabled)button.setAttribute('aria-disabled','true');
    else button.removeAttribute('aria-disabled');
  }
}

async function act(run,target=$('msg'),trigger=null){
  if(busy||loading||needsRefresh||parked||document.hidden)return;
  busy=true;markProgressWrite(true);
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),5000);
  const startedFocus=document.activeElement,expectedAccount=accountId;
  target.textContent='Сохраняем…';target.classList.remove('bad');
  try{
    const progress=await run(controller.signal);
    if(controller.signal.aborted||!validProgress(progress))throw new Error('progress_unconfirmed');
    if(progress.accountId!==expectedAccount)throw new Error('progress_account_changed');
    const restore=trigger&&document.activeElement===trigger&&!document.hidden;
    const rows=render(progress);
    if(restore){
      // A settled reward disables or replaces its button. Keep keyboard
      // focus close to that reward; never pull it back after navigation.
      if(trigger===$('daily')&&trigger.disabled)$('daily-title')?.focus({preventScroll:true});
      else if(trigger.dataset.progressQuest!==undefined){
        const row=rows.get(trigger.dataset.progressQuest);
        (row??$('quests-title'))?.focus({preventScroll:true});
      }
    }
    target.textContent=target!==$('msg')?'Сохранено.':'';
  }catch(error){
    if(error.status===401||error.message==='progress_account_changed'){
      showAccountBoundary(error.status===401,document.activeElement===startedFocus);
    }else if(!controller.signal.aborted&&error.status>=400&&error.status<500){
      target.textContent=errors[error.message]||'Не получилось. Попробуй ещё раз.';
      target.classList.add('bad');
    }else{
      // The write may already have committed. Never send it again for
      // the player; a fresh read is the only next action on this screen.
      const moveFocus=$('content').contains(document.activeElement)&&document.activeElement===startedFocus;
      needsRefresh=true;$('content').hidden=true;
      $('msg').textContent='Сервер не подтвердил действие. Сначала обнови прогресс, чтобы узнать результат.';
      $('msg').classList.add('bad');
      if(retry){retry.hidden=false;if(moveFocus&&!document.hidden)retry.focus({preventScroll:true});}
      else $('msg').textContent+=' Обнови страницу.';
    }
  }finally{clearTimeout(timeout);busy=false;markProgressWrite(false);resumeProgress();}
}

$('daily').addEventListener('click',event=>act(signal=>api('/api/account/daily',{},signal),$('msg'),event.currentTarget));
$('name-form').addEventListener('submit',event=>{
  event.preventDefault();
  const value=$('name').value.trim();
  act(signal=>api('/api/account/display-name',{displayName:value||null},signal),$('name-msg'));
});

const retry=$('progress-retry');
const validProgress=p=>p&&Number.isSafeInteger(p.accountId)&&p.accountId>0&&
  ['xp','level','levelXp','nextLevelXp','balance'].every(key=>Number.isSafeInteger(p[key])&&p[key]>=0)&&
  p.nextLevelXp>p.levelXp&&typeof p.daily?.claimed==='boolean'&&Number.isSafeInteger(p.daily.coins)&&
  Array.isArray(p.quests)&&p.quests.every(q=>q&&typeof q.id==='string'&&typeof q.title==='string'&&
    typeof q.done==='boolean'&&typeof q.claimed==='boolean'&&
    ['coins','goal','progress'].every(key=>Number.isSafeInteger(q[key])&&q[key]>=0)&&q.goal>0);

let loading=false,needsRefresh=false;
async function loadProgress(){
  if(loading||busy)return;
  loading=true;
  const expectedAccount=accountId;
  const message=$('msg'),controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),5000);
  message.textContent='Загружаем прогресс…';message.classList.remove('bad');
  retry?.setAttribute('aria-disabled','true');
  function recovered(){
    const focused=retry&&document.activeElement===retry;
    if(retry)retry.hidden=true;
    message.textContent='';
    if(focused&&!document.hidden)$('progress-title')?.focus({preventScroll:true});
  }
  try{
    const progress=await api('/api/account/progress',undefined,controller.signal);
    if(controller.signal.aborted||!validProgress(progress))throw new Error('progress_unconfirmed');
    if(expectedAccount!==null&&progress.accountId!==expectedAccount)throw new Error('progress_account_changed');
    needsRefresh=false;render(progress);
    if(!parked&&parkedNameDraft!==null){$('name').value=parkedNameDraft;parkedNameDraft=null;}
    recovered();
  }catch(error){
    if(!controller.signal.aborted&&(error.status===401||error.message==='progress_account_changed')){
      if(needsRefresh){
        showAccountBoundary(error.status===401,Boolean(retry&&document.activeElement===retry));
        return;
      }
      $('login').hidden=false;recovered();return;
    }
    message.textContent=controller.signal.aborted?'Сервер долго не отвечает. Повтори загрузку.':
      'Не удалось загрузить прогресс. Повтори загрузку.';
    message.classList.add('bad');
    if(retry)retry.hidden=false;
  }finally{
    clearTimeout(timeout);loading=false;retry?.removeAttribute('aria-disabled');
    resumeProgress();
  }
}
// The tab may be restored with a different login cookie. Hide the
// previous view pending a same-account read; don't repeat pending writes.
function parkProgress(){
  if(parked||accountId===null)return;
  parked=true;
  const draft=$('name').value;
  if(!needsRefresh&&draft!==lastServerName)parkedNameDraft=draft;
  $('content').hidden=true;
}
function resumeProgress(){
  if(!parked||document.hidden||busy||loading)return;
  parked=false;
  if(accountId===null)return;
  needsRefresh=true;void loadProgress();
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)parkProgress();else resumeProgress();});
addEventListener('pagehide',parkProgress);
addEventListener('pageshow',event=>{if(event.persisted)resumeProgress();});
retry?.addEventListener('click',()=>void loadProgress());
void loadProgress();
