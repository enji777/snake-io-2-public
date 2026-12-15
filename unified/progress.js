const $=id=>document.getElementById(id);
const errors={
  quest_incomplete:'Задание ещё не выполнено.',
  display_name_taken:'Это имя уже занято.',
  invalid_display_name:'Такое имя нельзя: 3–16 символов, буквы, цифры, пробел, _ . - и без мата.',
  balance_limit:'Достигнут предел баланса.',
  try_later:'Слишком часто. Попробуй через минуту.',
};
let busy=false,accountId=null,parked=document.hidden,lastServerName='',nameFocusOnReturn=null;
let pageParked=false;
let nameNeedsReadback=false,questFocusOnReturn=null;
let rewardNeedsReadback=null;
let paintedQuests={accountId:null,signature:null,rows:new Map()};

async function api(path,body,signal){
  const response=await fetch(path,body===undefined?{cache:'no-store',credentials:'same-origin',signal}:{
    method:'POST',credentials:'same-origin',signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(accountId)},body:JSON.stringify(body)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
    if(response.status===401&&!['login_required','staging_access_required'].includes(data?.error)){
      // The response may be from an intermediary rather than the game.
      // Keep any draft and resolve a possibly committed write by reading.
      throw Error('progress_unconfirmed');
    }
    const error=new Error(data?.error||String(response.status));error.status=response.status;throw error;
  }
  return data;
}

function paintProgressReset(progress){
  const node=$('progress-reset-note');
  if(!node)return; // Older cached markup still has the UTC hint.
  const instant=progress?.resetsAt,day=progress?.day;
  const parsedDay=typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)?Date.parse(day+'T00:00:00Z'):NaN;
  let copy='Обновление в 00:00 UTC.';
  if(Number.isSafeInteger(instant)&&Number.isFinite(parsedDay)&&instant===parsedDay+86400000&&
     new Date(parsedDay).toISOString().slice(0,10)===day){
    try{
      const format=new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
      copy='Следующее обновление по серверу: '+format.format(instant)+' (твоё местное время).';
    }catch{/* Keep the UTC hint on older browsers. */}
  }
  if(node.textContent!==copy)node.textContent=copy;
}

function render(p,{submittedDraft}={}){
  const name=$('name'),draft=name.value;
  // Same-account reads and reward responses must not erase a local edit.
  // An accepted name write can normalize the submitted text, not newer edits.
  const keepDraft=accountId===p.accountId&&(submittedDraft===undefined?draft!==lastServerName:draft!==submittedDraft);
  accountId=p.accountId;
  $('login').hidden=true;$('content').hidden=parked;
  paintProgressReset(p);
  $('level').textContent=p.level;
  $('balance').textContent=p.balance;
  const span=p.nextLevelXp-p.levelXp,done=p.xp-p.levelXp;
  $('bar').style.width=Math.max(0,Math.min(100,done/span*100))+'%';
  $('xp').textContent=`${p.xp} опыта · до уровня ${p.level+1}: ${p.nextLevelXp-p.xp}`;
  const daily=$('daily');
  daily.disabled=p.daily.claimed;
  daily.textContent=p.daily.claimed?'Получено':`+${p.daily.coins} монет`;
  $('daily-note').textContent=p.daily.claimed?'Приходи завтра за новой.':'Раз в сутки, просто за то, что зашёл.';
  const signature=JSON.stringify(p.quests.map(q=>[q.id,q.title,q.done,q.claimed,q.coins,q.goal,q.progress]));
  let rows=paintedQuests.rows;
  if(paintedQuests.accountId!==p.accountId||paintedQuests.signature!==signature){
    const list=$('quests');
    list.replaceChildren();rows=new Map();
    paintedQuests={accountId:p.accountId,signature,rows};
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
  }
  lastServerName=p.displayName??'';
  if(!keepDraft&&name.value!==lastServerName)name.value=lastServerName;
  return rows;
}

function showProgressAccessBoundary(moveFocus){
  needsRefresh=true;
  const message=$('msg'),link=$('progress-access-link');
  $('content').hidden=true;$('login').hidden=true;
  const reopen=$('progress-reopen');if(reopen)reopen.hidden=true;
  if(retry)retry.hidden=true;
  if(link)link.hidden=false;
  message.classList.remove('bad');
  message.textContent='Доступ к стенду закончился. Снова открой вход по коду.';
  if(moveFocus&&!document.hidden)(link??$('progress-title'))?.focus({preventScroll:true});
}

function showAccountBoundary(signedOut,moveFocus){
  accountId=null;needsRefresh=true;lastServerName='';nameFocusOnReturn=null;questFocusOnReturn=null;$('name').value='';
  nameNeedsReadback=false;rewardNeedsReadback=null;$('name-msg').textContent='';
  const message=$('msg'),reopen=$('progress-reopen'),login=$('login');
  $('content').hidden=true;
  login.hidden=!signedOut;
  if(retry)retry.hidden=true;
  if(reopen)reopen.hidden=signedOut;
  const access=$('progress-access-link');if(access)access.hidden=true;
  message.textContent=signedOut?'Сеанс закончился. Войди снова, чтобы продолжить.':
    'Аккаунт изменился. Открой прогресс заново, чтобы продолжить.';
  if(moveFocus&&!document.hidden)(signedOut?login.querySelector('a'):reopen??$('progress-title'))?.focus({preventScroll:true});
}

function markProgressWrite(value){
  const content=$('content');
  if(refreshDay)refreshDay.setAttribute('aria-disabled',String(value||loading));
  if(value)content.setAttribute('aria-busy','true');
  else content.removeAttribute('aria-busy');
  for(const button of content.querySelectorAll('#daily,#name-save,[data-progress-quest]')){
    if(value&&!button.disabled)button.setAttribute('aria-disabled','true');
    else button.removeAttribute('aria-disabled');
  }
}

async function act(run,target=$('msg'),trigger=null,submittedDraft){
  if(busy||loading||needsRefresh||parked||pageParked||document.hidden||navigator.onLine===false)return;
  busy=true;markProgressWrite(true);
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),5000);
  const startedFocus=document.activeElement,expectedAccount=accountId;
  target.textContent='Сохраняем…';target.classList.remove('bad');
  try{
    const progress=await run(controller.signal);
    if(controller.signal.aborted||!validProgress(progress))throw new Error('progress_unconfirmed');
    if(progress.accountId!==expectedAccount)throw new Error('progress_account_changed');
    const restore=trigger&&document.activeElement===trigger&&!document.hidden;
    const rows=render(progress,{submittedDraft});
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
    if(error.message==='staging_access_required'&&(error.status===401||error.status===403)){
      showProgressAccessBoundary(document.activeElement===startedFocus);
    }else if(error.status===401||error.message==='progress_account_changed'){
      showAccountBoundary(error.status===401,document.activeElement===startedFocus);
    }else if(!controller.signal.aborted&&error.status>=400&&error.status<500){
      target.textContent=errors[error.message]||'Не получилось. Попробуй ещё раз.';
      target.classList.add('bad');
    }else{
      // The write may already have committed. Never send it again for
      // the player; a fresh read is the only next action on this screen.
      const moveFocus=$('content').contains(document.activeElement)&&document.activeElement===startedFocus;
      if(submittedDraft!==undefined){nameNeedsReadback=true;target.textContent='';}
      else if(trigger===$('daily'))rewardNeedsReadback={accountId:expectedAccount,kind:'daily'};
      else if(trigger?.dataset.progressQuest!==undefined)
        rewardNeedsReadback={accountId:expectedAccount,kind:'quest',id:trigger.dataset.progressQuest};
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
  const draft=$('name').value;
  act(signal=>api('/api/account/display-name',{displayName:draft.trim()||null},signal),$('name-msg'),null,draft);
});

function rewardReadbackText(reward,progress){
  // Read only the current quest/daily flag. It can reflect a different tab
  // or a new day, so never claim this request made the grant.
  if(reward?.accountId!==progress.accountId)return '';
  if(reward.kind==='daily')return progress.daily.claimed?'Награда дня уже получена.':'Текущая награда дня ещё не получена.';
  const quest=progress.quests.find(q=>q.id===reward.id);
  if(!quest)return 'Этого задания больше нет в текущем списке.';
  return quest.claimed?'Награда за задание «'+quest.title+'» уже получена.':
    'Награда за задание «'+quest.title+'» ещё не получена.';
}

const retry=$('progress-retry'),refreshDay=$('progress-refresh-day');
const validProgress=p=>p&&Number.isSafeInteger(p.accountId)&&p.accountId>0&&
  ['xp','level','levelXp','nextLevelXp','balance'].every(key=>Number.isSafeInteger(p[key])&&p[key]>=0)&&
  p.nextLevelXp>p.levelXp&&(p.displayName==null||typeof p.displayName==='string')&&typeof p.daily?.claimed==='boolean'&&Number.isSafeInteger(p.daily.coins)&&
  Array.isArray(p.quests)&&p.quests.every(q=>q&&typeof q.id==='string'&&typeof q.title==='string'&&
    typeof q.done==='boolean'&&typeof q.claimed==='boolean'&&
    ['coins','goal','progress'].every(key=>Number.isSafeInteger(q[key])&&q[key]>=0)&&q.goal>0);

let loading=false,needsRefresh=false,progressRead=null;
async function loadProgress(){
  if(pageParked||loading||busy)return;
  if(navigator.onLine===false){parkOfflineProgress();return;}
  loading=true;
  const expectedAccount=accountId;
  const message=$('msg'),controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),5000);
  const read={controller,timeout};
  progressRead=read;
  message.textContent='Загружаем прогресс…';message.classList.remove('bad');
  retry?.setAttribute('aria-disabled','true');
  refreshDay?.setAttribute('aria-disabled','true');
  function recovered(text='',fallback=null){
    const link=$('progress-access-link'),active=document.activeElement;
    const focused=(retry&&active===retry)||(link&&active===link);
    if(retry)retry.hidden=true;
    if(link)link.hidden=true;
    message.textContent=text;
    if(focused&&!document.hidden)(fallback??$('progress-title'))?.focus({preventScroll:true});
  }
  try{
    const progress=await api('/api/account/progress',undefined,controller.signal);
    if(progressRead!==read)return;
    // The first GET can have captured a different login before this tab
    // went into the background. Don't adopt it as the account on return.
    if(parked&&expectedAccount===null)return;
    if(controller.signal.aborted||!validProgress(progress))throw new Error('progress_unconfirmed');
    if(expectedAccount!==null&&progress.accountId!==expectedAccount)throw new Error('progress_account_changed');
    needsRefresh=false;const rows=render(progress),reward=rewardNeedsReadback;
    rewardNeedsReadback=null;
    const rewardMessage=rewardReadbackText(reward,progress);
    const rewardPlace=rewardMessage?(reward.kind==='daily'?$('daily-title'):
      rows.get(reward.id)??$('quests-title')):null;
    recovered(rewardMessage,rewardPlace);
    const saved=nameFocusOnReturn,quest=questFocusOnReturn;
    nameFocusOnReturn=null;questFocusOnReturn=null;
    const name=$('name');
    if(nameNeedsReadback){
      nameNeedsReadback=false;
      const nameStatus=$('name-msg');
      nameStatus.classList.remove('bad');
      nameStatus.textContent=(lastServerName?'Сохранённое имя: «'+lastServerName+'».':'Сохранённое имя не задано.')+
        (name.value.trim()===lastServerName?'':' Черновик остался в поле.');
    }
    if(saved?.accountId===progress.accountId&&saved.value===name.value&&!document.hidden&&
       document.activeElement===document.body){
      name.focus({preventScroll:true});
      if(Number.isInteger(saved.start)&&Number.isInteger(saved.end))
        name.setSelectionRange(saved.start,saved.end,saved.direction??'none');
    }else if(quest?.accountId===progress.accountId&&!document.hidden&&document.activeElement===document.body){
      const row=rows.get(quest.id),button=row?.querySelector('[data-progress-quest]');
      (quest.button&&button&&!button.disabled?button:row??$('quests-title'))?.focus({preventScroll:true});
    }
  }catch(error){
    if(progressRead!==read||parked&&expectedAccount===null)return;
    if(!controller.signal.aborted&&error.message==='staging_access_required'&&(error.status===401||error.status===403)){
      const active=document.activeElement;
      showProgressAccessBoundary($('content').contains(active)||active===retry);
      return;
    }
    if(!controller.signal.aborted&&(error.status===401||error.message==='progress_account_changed')){
      const access=$('progress-access-link');
      if(expectedAccount!==null||needsRefresh&&access?.hidden!==false){
        showAccountBoundary(error.status===401,Boolean((retry&&document.activeElement===retry)||
          (refreshDay&&document.activeElement===refreshDay)||(access&&document.activeElement===access)));
        return;
      }
      needsRefresh=false;$('login').hidden=false;recovered('', $('login').querySelector('a'));return;
    }
    message.textContent=controller.signal.aborted?'Сервер долго не отвечает. Повтори загрузку.':
      'Не удалось загрузить прогресс. Повтори загрузку.';
    message.classList.add('bad');
    if(retry)retry.hidden=false;
  }finally{
    clearTimeout(timeout);
    if(progressRead===read){
      progressRead=null;loading=false;retry?.removeAttribute('aria-disabled');refreshDay?.removeAttribute('aria-disabled');
      resumeProgress();
    }
  }
}
// The tab may be restored with a different login cookie. Hide the
// previous view pending a same-account read; don't repeat pending writes.
function parkProgress(){
  if(parked)return;
  parked=true;
  if(progressRead){
    // Retire only the read: a paused body must not block a fresh read
    // or repaint after return. Writes remain governed by their readback.
    const read=progressRead;
    progressRead=null;loading=false;clearTimeout(read.timeout);read.controller.abort();
    retry?.removeAttribute('aria-disabled');
    refreshDay?.removeAttribute('aria-disabled');
  }
  if(accountId===null)return;
  const name=$('name'),active=document.activeElement;
  nameFocusOnReturn=active===name?{accountId,value:name.value,
    start:name.selectionStart,end:name.selectionEnd,direction:name.selectionDirection}:null;
  questFocusOnReturn=null;
  if(active&&$('quests').contains(active)){
    const row=active.closest('li'),button=row?.querySelector('[data-progress-quest]');
    if(button)questFocusOnReturn={accountId,id:button.dataset.progressQuest,button:button===active};
  }
  $('content').hidden=true;
}
function resumeProgress(){
  if(pageParked||!parked||document.hidden||busy||loading||navigator.onLine===false)return;
  parked=false;
  if(accountId!==null)needsRefresh=true;
  void loadProgress();
}
document.addEventListener('focusin',event=>{
  if(document.hidden||event.target===document.body)return;
  if(event.target!==$('name'))nameFocusOnReturn=null;
  questFocusOnReturn=null;
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)parkProgress();else resumeProgress();});
addEventListener('pagehide',()=>{pageParked=true;parkProgress();});
addEventListener('pageshow',event=>{
  const wasParked=pageParked;
  pageParked=false;
  if(wasParked||event.persisted)resumeProgress();
});
function parkOfflineProgress(){
  parkProgress();
  if(retry&&!retry.hidden)retry.setAttribute('aria-disabled','true');
  const message=$('msg');
  message.classList.remove('bad');
  message.textContent='Нет связи. Проверим прогресс после подключения.';
}
// Revalidate the account by reading, never replay a reward or name change.
addEventListener('offline',parkOfflineProgress);
addEventListener('online',()=>{
  if(document.hidden)return;
  if(parked)resumeProgress();
  else if(retry&&!retry.hidden)void loadProgress();
});
retry?.addEventListener('click',()=>void loadProgress());
if(refreshDay){
  refreshDay.hidden=false;
  refreshDay.addEventListener('click',()=>{
    if(accountId===null||parked||document.hidden||$('content').hidden||navigator.onLine===false)return;
    void loadProgress(); // Revalidate the day; never claim a reward.
  });
}
void loadProgress();
