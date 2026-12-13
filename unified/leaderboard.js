const defaults={period:'week',arena:''};
const values={period:new Set(['day','week','all']),arena:new Set(['','night','ice'])};
function filtersFromUrl(){
  const url=new URL(location.href);
  return Object.fromEntries(Object.keys(defaults).map(key=>{
    const incoming=url.searchParams.getAll(key);
    return [key,incoming.length===1&&values[key].has(incoming[0])?incoming[0]:defaults[key]];
  }));
}
const state=filtersFromUrl();
const groups=Object.fromEntries(Object.keys(defaults).map(key=>[key,document.getElementById(key)]));
const rows=document.getElementById('rows');
const status=document.getElementById('status');
const retry=document.getElementById('leaderboard-retry');
const boardFreshMs=15000;
let pending=null,lastFilter=null,updatedAt=null;
function paintFilters(){
  for(const [key,group] of Object.entries(groups))
    for(const button of group.querySelectorAll('button[data-value]'))
      button.setAttribute('aria-pressed',String(button.dataset.value===state[key]));
}
function rememberFilters(){
  const url=new URL(location.href);
  for(const [key,value] of Object.entries(state)){
    if(value===defaults[key])url.searchParams.delete(key);
    else url.searchParams.set(key,value);
  }
  // An unavailable history API does not prevent filtering this visit.
  try{if(url.href!==location.href)history.pushState(null,'',url);}catch{}
}
function selectedFilter(key){return groups[key].querySelector('button[aria-pressed="true"]');}
const validRows=data=>Array.isArray(data?.rows)&&data.rows.length<=20&&data.rows.every(row=>
  row&&typeof row.name==='string'&&row.name.trim()&&
  Number.isSafeInteger(row.place)&&row.place>0&&
  ['wins','best','matches'].every(key=>Number.isSafeInteger(row[key])&&row[key]>=0));

function cell(text,className){
  const td=document.createElement('td');
  td.textContent=String(text);
  if(className)td.className=className;
  return td;
}

function render(data){
  rows.replaceChildren();
  if(!data.rows.length){
    status.hidden=false;
    status.textContent='Для этого периода и арены пока нет результатов. В игре войди через «Войти / профиль», затем создай комнату «На время · 60 секунд» или присоединись к такой комнате.';
    return;
  }
  status.hidden=true;
  for(const row of data.rows){
    const tr=document.createElement('tr');
    if(row.place===1)tr.className='top1';
    tr.append(cell(row.place,'place'),cell(row.name),cell(row.wins),cell(row.best),cell(row.matches));
    rows.append(tr);
  }
}

async function load(retrying=false){
  pending?.abort();
  const controller=new AbortController();
  pending=controller;updatedAt=null;
  const timer=setTimeout(()=>controller.abort(),5000);
  rows.replaceChildren();
  rows.setAttribute('aria-busy','true');
  status.hidden=false;status.textContent='Загружаем…';
  if(retry){
    retry.hidden=!retrying;
    retry.setAttribute('aria-disabled','true');
  }
  const query=new URLSearchParams({period:state.period});
  if(state.arena)query.set('arena',state.arena);
  try{
    const response=await fetch('/api/account/leaderboard?'+query,{cache:'no-store',credentials:'same-origin',signal:controller.signal});
    if(!response.ok)throw new Error('board_unavailable');
    const data=await response.json();
    if(controller!==pending)return;
    if(controller.signal.aborted||!validRows(data))throw new Error('board_unconfirmed');
    render(data);updatedAt=Date.now();
    if(retry){
      const restoreFocus=document.activeElement===retry;
      retry.hidden=true;
      if(restoreFocus&&!document.hidden)lastFilter?.focus({preventScroll:true});
    }
  }catch{
    if(controller!==pending)return;
    status.hidden=false;
    status.textContent=controller.signal.aborted?'Сервер долго не отвечает. Повтори загрузку.':
      'Не удалось загрузить таблицу. Попробуй ещё раз.';
    if(retry)retry.hidden=false;
  }finally{
    clearTimeout(timer);
    if(controller===pending){
      pending=null;
      rows.removeAttribute('aria-busy');
      retry?.removeAttribute('aria-disabled');
    }
  }
}

retry?.addEventListener('click',()=>{if(!pending)void load(true);});

for(const [key,group] of Object.entries(groups)){
  group.addEventListener('click',event=>{
    const button=event.target.closest('button[data-value]');
    if(!button||!values[key].has(button.dataset.value)||state[key]===button.dataset.value)return;
    state[key]=button.dataset.value;lastFilter=button;
    paintFilters();rememberFilters();void load();
  });
}

function restoreFilters(){
  const next=filtersFromUrl();
  const changed=Object.keys(defaults).find(key=>state[key]!==next[key]);
  if(!changed)return;
  const retryFocused=retry&&document.activeElement===retry;
  Object.assign(state,next);paintFilters();
  lastFilter=selectedFilter(changed);
  if(retryFocused&&!document.hidden)lastFilter?.focus({preventScroll:true});
  void load();
}
addEventListener('popstate',restoreFilters);
function refreshReturnedBoard(){
  restoreFilters();
  if(document.hidden||pending)return;
  const age=updatedAt===null?Infinity:Date.now()-updatedAt;
  // A return may restore the same URL with old rows (including an empty
  // board). Revalidate once, not on short switches or while a read is live.
  if(age<0||age>=boardFreshMs)void load(retry===document.activeElement);
}
addEventListener('pageshow',event=>{if(event.persisted)refreshReturnedBoard();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshReturnedBoard();});
paintFilters();lastFilter=selectedFilter('period');
void load();
