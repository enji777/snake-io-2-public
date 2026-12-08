const state={period:'week',arena:''};
const rows=document.getElementById('rows');
const status=document.getElementById('status');
let request=0;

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
    status.textContent='Пока пусто. Войди в аккаунт и сыграй обычный матч на время, чтобы попасть в таблицу.';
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

async function load(){
  const id=++request;
  status.hidden=false;status.textContent='Загружаем…';
  const query=new URLSearchParams({period:state.period});
  if(state.arena)query.set('arena',state.arena);
  try{
    const response=await fetch('/api/account/leaderboard?'+query,{cache:'no-store',credentials:'same-origin'});
    if(id!==request)return;
    if(!response.ok)throw new Error(String(response.status));
    const data=await response.json();
    if(id===request)render(data);
  }catch{
    if(id!==request)return;
    rows.replaceChildren();
    status.hidden=false;
    status.textContent='Не удалось загрузить таблицу. Попробуй обновить страницу.';
  }
}

for(const [groupId,key] of [['period','period'],['arena','arena']]){
  const group=document.getElementById(groupId);
  group.addEventListener('click',event=>{
    const button=event.target.closest('button[data-value]');
    if(!button||state[key]===button.dataset.value)return;
    state[key]=button.dataset.value;
    for(const b of group.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button));
    load();
  });
}

load();
