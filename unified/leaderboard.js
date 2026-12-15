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
const boardScope=document.getElementById('board-scope');
const periodLabel={day:'Последние 24 часа',week:'Последние 7 дней',all:'Всё время'};
const arenaLabel={'':'Все арены',night:'Ночной биом',ice:'Лёд'};
const retry=document.getElementById('leaderboard-retry');
const accessLink=document.getElementById('board-access-link');
let boardAccessRequired=false;
let boardParked=false;
const boardFreshMs=15000;
const share=document.getElementById('board-share'),shareFallback=document.getElementById('board-share-fallback');
const shareUrl=document.getElementById('board-share-url'),shareStatus=document.getElementById('board-share-status');
let shareAttempt=null;
function resetBoardShare(){
  if(!share||!shareFallback||!shareUrl||!shareStatus)return;
  if(shareAttempt)shareAttempt.stale=true;
  else share.removeAttribute('aria-disabled');
  shareFallback.hidden=true;shareUrl.value='';shareStatus.textContent='';
}
if(share&&shareFallback&&shareUrl&&shareStatus){
  share.hidden=false;
  share.addEventListener('click',async()=>{
    if(shareAttempt||boardParked||document.hidden)return;
    const url=new URL('/leaderboard',location.origin);
    for(const key of Object.keys(defaults))if(state[key]!==defaults[key])url.searchParams.set(key,state[key]);
    resetBoardShare();
    const attempt={key:boardQuery().toString()};
    shareAttempt=attempt;share.setAttribute('aria-disabled','true');
    let timer,copied=false;
    try{
      if(typeof navigator.clipboard?.writeText==='function'){
        await Promise.race([navigator.clipboard.writeText(url.href),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('clipboard_timeout')),1600);})]);
        copied=true;
      }
    }catch{/* A blocked clipboard gets a selectable link instead. */}
    finally{clearTimeout(timer);}
    if(shareAttempt!==attempt)return;
    shareAttempt=null;share.removeAttribute('aria-disabled');
    if(attempt.stale||document.hidden||attempt.key!==boardQuery().toString())return;
    if(copied){shareStatus.textContent='Ссылка с выбранными фильтрами скопирована.';return;}
    shareUrl.value=url.href;shareFallback.hidden=false;
    shareStatus.textContent='Не удалось скопировать автоматически. Скопируй ссылку из поля.';
    if(document.activeElement===share){shareUrl.focus({preventScroll:true});shareUrl.select();}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)resetBoardShare();});
  addEventListener('pagehide',resetBoardShare);
}
let pending=null,lastFilter=null,updatedAt=null,renderedKey=null,renderedContent=null;
function paintFilters(){
  for(const [key,group] of Object.entries(groups))
    for(const button of group.querySelectorAll('button[data-value]'))
      button.setAttribute('aria-pressed',String(button.dataset.value===state[key]));
  const scope=periodLabel[state.period]+' · '+arenaLabel[state.arena];
  if(boardScope&&boardScope.textContent!==scope)boardScope.textContent=scope;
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
function revealRetryFilter(){
  if(!lastFilter||document.hidden)return;
  lastFilter.focus({preventScroll:true});
  // On a full board the retry is near the bottom, far from the filters.
  // Reveal the chosen filter only when replacing the user's focused retry.
  const box=lastFilter.getBoundingClientRect(),viewport=window.visualViewport;
  const top=viewport?.offsetTop??0,bottom=top+(viewport?.height??window.innerHeight);
  if(box.top<top||box.bottom>bottom)lastFilter.scrollIntoView({block:'center',behavior:'instant'});
}
function validBoard(data,query){
  // Current servers echo the selected filters. Never adopt rows from an
  // intermediary that returns a different board with a successful status.
  if(!Array.isArray(data?.rows)||data.rows.length>20||
     ('period' in data&&data.period!==query.get('period'))||
     ('arena' in data&&data.arena!==query.get('arena')))return false;
  return data.rows.every((row,index)=>row&&typeof row.name==='string'&&row.name.trim()&&
    row.place===index+1&&['wins','best','matches'].every(key=>Number.isSafeInteger(row[key])&&row[key]>=0)&&
    row.wins<=row.matches);
}

function cell(text,className){
  const td=document.createElement('td');
  td.textContent=String(text);
  if(className)td.className=className;
  return td;
}

function render(data){
  // Identical refreshes should leave the current reading position intact.
  // Only rank and other displayed fields determine whether rows changed.
  const signature=JSON.stringify(data.rows.map(row=>[row.place,row.name,row.wins,row.best,row.matches]));
  if(!data.rows.length){
    if(rows.childElementCount)rows.replaceChildren();
    renderedContent=signature;
    status.hidden=false;
    status.textContent='Для этого периода и арены пока нет результатов. В игре войди через «Войти / профиль», затем создай комнату «На время · 60 секунд» или присоединись к такой комнате.';
    return;
  }
  status.hidden=true;
  if(renderedContent===signature)return;
  renderedContent=signature;
  rows.replaceChildren();
  for(const row of data.rows){
    const tr=document.createElement('tr');
    if(row.place===1)tr.className='top1';
    tr.append(cell(row.place,'place'),cell(row.name),cell(row.wins),cell(row.best),cell(row.matches));
    rows.append(tr);
  }
}

function boardQuery(){
  const query=new URLSearchParams({period:state.period});
  if(state.arena)query.set('arena',state.arena);
  return query;
}
function requireBoardAccess(){
  const moveFocus=!document.hidden&&document.activeElement===retry;
  boardAccessRequired=true;
  rows.replaceChildren();renderedKey=null;renderedContent=null;updatedAt=null;
  status.hidden=false;status.textContent='Доступ к стенду закончился. Снова открой вход по коду.';
  if(retry)retry.hidden=true;
  if(accessLink)accessLink.hidden=false;
  if(moveFocus)(accessLink??lastFilter)?.focus({preventScroll:true});
}
function parkOfflineBoard(){
  retireBoardRead();
  if(boardAccessRequired){requireBoardAccess();return;}
  updatedAt=null;status.hidden=false;
  const sameBoard=renderedKey===boardQuery().toString()&&rows.childElementCount>0;
  if(!sameBoard){rows.replaceChildren();renderedKey=null;renderedContent=null;}
  status.textContent=sameBoard?'Нет связи. Показаны последние загруженные результаты.':'Нет связи. Таблица обновится после подключения.';
  if(retry){
    // Leave an already focused Retry visible, but do not attempt a read.
    retry.setAttribute('aria-disabled','true');
  }
}
async function load(retrying=false){
  if(boardParked||document.hidden)return;
  if(navigator.onLine===false){parkOfflineBoard();return;}
  pending?.abort();
  const controller=new AbortController();
  pending=controller;updatedAt=null;
  const timer=setTimeout(()=>controller.abort(),5000);
  const query=boardQuery(),key=query.toString();
  // A transient error on tab return must not replace good rows with a
  // blank board. Never retain rows when the selected filters differ.
  const keepRows=renderedKey===key&&rows.childElementCount>0;
  if(!keepRows){rows.replaceChildren();renderedKey=null;renderedContent=null;}
  rows.setAttribute('aria-busy','true');
  status.hidden=false;status.textContent=keepRows?'Обновляем таблицу…':'Загружаем…';
  if(retry){
    retry.hidden=!retrying;
    retry.setAttribute('aria-disabled','true');
  }
  try{
    const response=await fetch('/api/account/leaderboard?'+key,{cache:'no-store',credentials:'same-origin',signal:controller.signal});
    if(response.status===401||response.status===403){
      const error=await response.json().catch(()=>null);
      if(controller!==pending)return;
      if(!controller.signal.aborted&&error?.error==='staging_access_required'){
        requireBoardAccess();return;
      }
      throw new Error('board_unavailable');
    }
    if(!response.ok)throw new Error('board_unavailable');
    const data=await response.json();
    if(controller!==pending)return;
    if(controller.signal.aborted||!validBoard(data,query))throw new Error('board_unconfirmed');
    const restoreFocus=(retry&&document.activeElement===retry)||(accessLink&&document.activeElement===accessLink);
    boardAccessRequired=false;
    if(accessLink)accessLink.hidden=true;
    render(data);renderedKey=key;updatedAt=Date.now();
    if(retry)retry.hidden=true;
    if(restoreFocus)revealRetryFilter();
  }catch{
    if(controller!==pending)return;
    if(boardAccessRequired){requireBoardAccess();return;}
    status.hidden=false;
    status.textContent=keepRows?'Не удалось обновить таблицу. Показаны последние загруженные результаты.':
      controller.signal.aborted?'Сервер долго не отвечает. Повтори загрузку.':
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

retry?.addEventListener('click',()=>{if(!pending&&navigator.onLine!==false)void load(true);});

for(const [key,group] of Object.entries(groups)){
  group.addEventListener('click',event=>{
    if(boardParked||document.hidden)return;
    const button=event.target.closest('button[data-value]');
    if(!button||!values[key].has(button.dataset.value)||state[key]===button.dataset.value)return;
    state[key]=button.dataset.value;lastFilter=button;resetBoardShare();
    paintFilters();rememberFilters();void load();
  });
}

function restoreFilters(){
  if(boardParked||document.hidden)return;
  const next=filtersFromUrl();
  const changed=Object.keys(defaults).find(key=>state[key]!==next[key]);
  if(!changed)return;
  const retryFocused=retry&&document.activeElement===retry;
  Object.assign(state,next);resetBoardShare();paintFilters();
  lastFilter=selectedFilter(changed);
  if(retryFocused)revealRetryFilter();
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
addEventListener('offline',parkOfflineBoard);
addEventListener('online',refreshReturnedBoard);
function retireBoardRead(){
  if(!pending)return;
  // A suspended request must not block a fresh foreground read or repaint
  // the board after it resumes. Keep the last confirmed rows if they match.
  const retired=pending;
  pending=null;
  updatedAt=null;
  retired.abort();
  rows.removeAttribute('aria-busy');
  retry?.removeAttribute('aria-disabled');
}
addEventListener('pagehide',()=>{boardParked=true;retireBoardRead();});
addEventListener('pageshow',event=>{
  const wasParked=boardParked;
  boardParked=false;
  if(wasParked||event.persisted)refreshReturnedBoard();
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)retireBoardRead();
  else refreshReturnedBoard();
});
paintFilters();lastFilter=selectedFilter('period');
void load();
