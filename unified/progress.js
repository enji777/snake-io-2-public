const $=id=>document.getElementById(id);
const errors={
  quest_incomplete:'Задание ещё не выполнено.',
  display_name_taken:'Это имя уже занято.',
  invalid_display_name:'Такое имя нельзя: 3–16 символов, буквы, цифры, пробел, _ . - и без мата.',
  balance_limit:'Достигнут предел баланса.',
  try_later:'Слишком часто. Попробуй через минуту.',
};
let busy=false,accountId=null;

async function api(path,body){
  const response=await fetch(path,body===undefined?{cache:'no-store',credentials:'same-origin'}:{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(accountId)},body:JSON.stringify(body)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(data.error||String(response.status));error.status=response.status;throw error;}
  return data;
}

function render(p){
  accountId=p.accountId;
  $('login').hidden=true;$('content').hidden=false;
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
  for(const q of p.quests){
    const li=document.createElement('li');
    const row=document.createElement('div');row.className='row';
    const title=document.createElement('div');title.textContent=q.title;
    const button=document.createElement('button');button.type='button';
    button.disabled=q.claimed||!q.done;
    button.textContent=q.claimed?'Получено':`+${q.coins}`;
    if(!q.claimed&&q.done)button.addEventListener('click',()=>act(()=>api('/api/account/quests/claim',{questId:q.id})));
    row.append(title,button);
    const bar=document.createElement('div');bar.className='bar';
    const fill=document.createElement('i');fill.style.width=(q.progress/q.goal*100)+'%';bar.append(fill);
    const note=document.createElement('div');note.className='muted';note.textContent=`${q.progress} / ${q.goal}`;
    li.append(row,bar,note);list.append(li);
  }
  if(document.activeElement!==$('name'))$('name').value=p.displayName??'';
}

async function act(run,target=$('msg')){
  if(busy)return;busy=true;target.textContent='';target.classList.remove('bad');
  try{render(await run());if(target!==$('msg'))target.textContent='Сохранено.';}
  catch(error){
    if(error.status===401||error.message==='progress_account_changed'){accountId=null;$('content').hidden=true;$('login').hidden=false;
      $('msg').textContent='Аккаунт изменился. Обнови страницу, прежде чем продолжать.';}
    else{target.textContent=errors[error.message]||'Не получилось. Попробуй ещё раз.';target.classList.add('bad');}
  }
  finally{busy=false;}
}

$('daily').addEventListener('click',()=>act(()=>api('/api/account/daily',{})));
$('name-form').addEventListener('submit',event=>{
  event.preventDefault();
  const value=$('name').value.trim();
  act(()=>api('/api/account/display-name',{displayName:value||null}),$('name-msg'));
});

api('/api/account/progress').then(render).catch(error=>{
  if(error.status===401){$('login').hidden=false;return;}
  $('msg').textContent='Не удалось загрузить прогресс. Обнови страницу.';$('msg').classList.add('bad');
});
