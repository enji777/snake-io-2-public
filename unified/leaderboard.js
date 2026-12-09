const state={period:'week',arena:''};
const rows=document.getElementById('rows');
const status=document.getElementById('status');
const retry=document.getElementById('leaderboard-retry');
let pending=null,lastFilter=document.querySelector('#period [aria-pressed="true"]');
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
  pending=controller;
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
    render(data);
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

for(const [groupId,key] of [['period','period'],['arena','arena']]){
  const group=document.getElementById(groupId);
  group.addEventListener('click',event=>{
    const button=event.target.closest('button[data-value]');
    if(!button||state[key]===button.dataset.value)return;
    state[key]=button.dataset.value;lastFilter=button;
    for(const b of group.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button));
    load();
  });
}

load();
