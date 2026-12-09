const $=id=>document.getElementById(id);
let token='',generation=0; // Keep credentials only in this page, never in browser storage.
const kinds={matches:'Матчи',daily:'Награда дня',quests:'Задания',purchases:'Покупки',starter:'Стартовые',other:'Прочее'};
const actions={ban:'Блокировка',unban:'Разблокировка',rename:'Сброс имени',backup:'Резервная копия'};
const when=t=>new Date(t).toLocaleString('ru-RU');

function msg(text,bad=false){$('msg').textContent=text;$('msg').classList.toggle('bad',bad);}
function cell(text,num){const td=document.createElement('td');td.textContent=String(text??'—');if(num)td.className='num';return td;}

async function api(path,body){
  const requestGeneration=generation;
  const init={cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer '+token}};
  if(body!==undefined){init.method='POST';init.headers['Content-Type']='application/json';init.body=JSON.stringify(body);}
  const response=await fetch('/api/account/admin/'+path,init);
  const data=await response.json().catch(()=>({}));
  if(requestGeneration!==generation)throw new Error('Сеанс админки завершён.');
  if(response.status===401||response.status===404){signOut();throw new Error(response.status===404?'Админка выключена на сервере.':'Неверный токен.');}
  if(response.status===429)throw new Error('Слишком много неудачных попыток, подожди минуту.');
  if(!response.ok)throw new Error(data.error||'Ошибка '+response.status);
  return data;
}

function metric(label,value,note){
  const box=document.createElement('div');box.className='metric';
  const b=document.createElement('b');b.textContent=String(value);
  const l=document.createElement('div');l.textContent=label;
  box.append(b,l);
  if(note){const n=document.createElement('div');n.className='muted';n.textContent=note;box.append(n);}
  return box;
}

async function loadStats(){
  const s=await api('stats');
  const d1=s.retentionD1.cohort?Math.round(s.retentionD1.returned/s.retentionD1.cohort*100)+'%':'—';
  $('metrics').replaceChildren(
    metric('Аккаунтов',s.accounts.total,`+${s.accounts.last24h} за сутки, +${s.accounts.last7d} за неделю`),
    metric('Матчей сегодня',s.matches.today,`${s.matches.last7d} за неделю`),
    metric('Игроков сегодня',s.players.today,`${s.players.last7d} за неделю`),
    metric('Сыграли хоть раз',s.funnel.playedOnce,`из ${s.funnel.registered} зарегистрированных`),
    metric('Играли 2+ дня',s.funnel.playedTwoDays,'вернулись хотя бы раз'),
    metric('Вернулись на 2-й день',d1,`из ${s.retentionD1.cohort} вчерашних новичков`),
    metric('Заблокировано',s.accounts.banned),
  );
  $('series').replaceChildren(...s.series.slice().reverse().map(r=>{
    const tr=document.createElement('tr');tr.append(cell(r.day),cell(r.newAccounts,1),cell(r.matches,1),cell(r.players,1));return tr;
  }));
  const coins=Object.entries(s.coinsToday);
  $('coins').replaceChildren(...(coins.length?coins:[['—',{total:0,count:0}]]).map(([k,v])=>{
    const tr=document.createElement('tr');tr.append(cell(kinds[k]??k),cell(v.total,1),cell(v.count,1));return tr;
  }));
  $('log').replaceChildren(...s.log.map(r=>{
    const tr=document.createElement('tr');tr.append(cell(when(r.time)),cell(actions[r.action]??r.action),cell(r.accountId),cell(r.detail));return tr;
  }));
}

async function loadAccounts(){
  const {accounts}=await api('accounts?q='+encodeURIComponent($('query').value.trim()));
  $('accounts').replaceChildren(...accounts.map(a=>{
    const tr=document.createElement('tr');
    const name=cell(a.displayName);
    if(a.banned){const tag=document.createElement('span');tag.className='tag';tag.textContent='бан';name.append(' ',tag);}
    const tools=document.createElement('td');tools.style.display='flex';tools.style.gap='6px';
    const rename=document.createElement('button');rename.type='button';rename.className='ghost';rename.textContent='Сбросить имя';
    rename.disabled=!a.displayName;
    rename.addEventListener('click',()=>act(()=>api('rename',{accountId:a.id}),'Имя сброшено.'));
    const ban=document.createElement('button');ban.type='button';ban.className=a.banned?'ghost':'danger';
    ban.textContent=a.banned?'Разблокировать':'Заблокировать';
    ban.addEventListener('click',()=>{
      if(!a.banned&&!confirm(`Заблокировать ${a.login} (ID ${a.id})? Все его сессии закроются, имя сбросится.`))return;
      act(()=>api('ban',{accountId:a.id,banned:!a.banned}),a.banned?'Разблокирован.':'Заблокирован.');
    });
    tools.append(rename,ban);
    tr.append(cell(a.id),cell(a.login),name,cell(a.balance,1),cell(new Date(a.createdAt).toLocaleDateString('ru-RU')),tools);
    return tr;
  }));
  if(!accounts.length){const tr=document.createElement('tr');tr.append(cell('Никого не нашли'));$('accounts').replaceChildren(tr);}
}

async function act(run,done){
  const current=generation;
  try{await run();if(current!==generation)return;msg(done);await Promise.all([loadStats(),loadAccounts()]);}catch(error){if(current===generation||!token)msg(error.message,true);}
}

function signOut(){generation++;token='';$('panel').hidden=true;$('logout').hidden=true;$('login').hidden=false;
  for(const id of ['metrics','series','coins','log','accounts'])$(id).replaceChildren();}
async function signIn(){
  $('login').hidden=true;$('panel').hidden=false;$('logout').hidden=false;
  try{await Promise.all([loadStats(),loadAccounts()]);msg('');}catch(error){msg(error.message,true);}
}

$('login-form').addEventListener('submit',e=>{e.preventDefault();const t=$('token').value.trim();if(!t)return;generation++;token=t;$('token').value='';signIn();});
$('logout').addEventListener('click',signOut);
$('refresh').addEventListener('click',()=>act(async()=>{},'Обновлено.'));
$('search-form').addEventListener('submit',e=>{e.preventDefault();loadAccounts().catch(error=>msg(error.message,true));});
$('backup').addEventListener('click',()=>act(async()=>{const r=await api('backup',{});msg('Копия: '+r.file);},'Резервная копия сохранена.'));
window.addEventListener('pagehide',signOut);
