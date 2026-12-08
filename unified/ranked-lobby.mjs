// For the opt-in local queue and simulation witness. This page never controls
// the simulated snake, starts Quick, or repeats any mutation automatically.
const byId=id=>document.getElementById(id);

const modes=new Map([
  ['guest','guest'],['ineligible','ineligible'],['idle','idle'],['searching','searching'],
  ['ready_check','ready_check'],['handoff','starting'],['starting','starting'],['running','running'],
  ['confirmed','confirmed'],['finished','confirmed'],['blocked','blocked'],
  ['start_unconfirmed','blocked'],['needs_settlement','saving'],['settlement_unconfirmed','blocked'],
]);
const inFlightPoll=new Set(['searching','ready_check','starting','running','saving','blocked']);
const opaqueId=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function checkedView(body){
  const validAccount=Number.isSafeInteger(body?.accountId)&&body.accountId>0;
  if(!body||(!validAccount&&body.accountId!==null)||body.expected!==10||
    !Number.isInteger(body.completed)||body.completed<0||body.completed>body.expected||
    !(body.rating===null||Number.isSafeInteger(body.rating))||typeof body.canEnroll!=='boolean'||
    !modes.has(body.state))throw Error('ranked_status_invalid');
  let state=modes.get(body.state);
  if(body.accountId===null){
    if(body.canEnroll||!['guest','idle','ineligible'].includes(state))throw Error('ranked_status_invalid');
    state='guest';
  }else if(state==='guest')throw Error('ranked_status_invalid');
  else if((state==='idle'||state==='blocked')&&body.completed<body.expected)state='ineligible';
  if(state==='searching'&&!opaqueId(body.ticketId)||
    state==='ready_check'&&(!opaqueId(body.proposalId)||typeof body.ready!=='boolean')||
    body.remainingMs!==undefined&&(!Number.isFinite(body.remainingMs)||body.remainingMs<0||body.remainingMs>600_000)||
    body.offerQuickChoice!==undefined&&typeof body.offerQuickChoice!=='boolean')
    throw Error('ranked_status_invalid');
  const {accountId,expected,completed,rating,ticketId,proposalId,ready,remainingMs,offerQuickChoice}=body;
  return {state,accountId,expected,completed,rating,canEnroll:body.canEnroll,
    ticketId,proposalId,ready,remainingMs,offerQuickChoice};
}

function mountRankedLobby(panel){
  let arenaMount=null;
  if(document.getElementById('ranked-arena')){
    void import('/ranked-arena.mjs').then(({mountRankedArena})=>{
      arenaMount=mountRankedArena();
      draw();
    }).catch(()=>{});
  }

  const lobby=byId('lobby'), heading=byId('ranked-heading'), status=byId('ranked-status');
  const progress=byId('ranked-progress'), rating=byId('ranked-rating'), timer=byId('ranked-time');
  const enqueue=byId('ranked-enqueue'), ready=byId('ranked-ready'), cancel=byId('ranked-cancel');
  const refresh=byId('ranked-refresh'), login=byId('ranked-login'), quick=byId('ranked-quick');
  const quickNote=byId('ranked-quick-note');
  const quickEntry=byId('quick'), accountEntry=byId('shell-account-button');
  const formatMmr=new Intl.NumberFormat('ru',{maximumFractionDigits:0});
  let view=null,flight=null,stale=true,readAt=-Infinity,notice='',noticeUntil=0,deferredRead=false,identityRevision=0;
  const visible=()=>!document.hidden&&panel.open&&!lobby?.hidden;
  const change=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
  const tell=(text,ms=0)=>{notice=text;noticeUntil=ms?performance.now()+ms:0;};
  const actionable=()=>visible()&&view!==null&&!stale&&flight?.kind!=='write';
  const displaySeconds=()=>view?.state==='ready_check'&&view.remainingMs!==undefined?
    Math.max(0,Math.ceil((view.remainingMs-Math.max(0,performance.now()-readAt))/1000)):null;

  function draw(){
    arenaMount?.sync(view);
    const focused=document.activeElement, state=view?.state;
    const ordinary=byId('join');
    if(ordinary&&arenaMount){
      const lock=state==='running';
      if(ordinary.inert!==lock)ordinary.inert=lock;
    }
    const time=displaySeconds(), canQueue=(state==='idle'||state==='confirmed')&&view?.canEnroll===true&&view.completed===view.expected;
    const checking=state==='ready_check';
    enqueue.hidden=!canQueue;
    ready.hidden=!checking||view.ready;
    cancel.hidden=state!=='searching'&&!checking;
    change(cancel,checking?'Отказаться от дуэли':'Отменить поиск');
    login.hidden=state!=='guest'||!accountEntry;
    const canOffer=state==='searching'&&view.offerQuickChoice===true&&quickEntry&&!quickEntry.hidden;
    quick.hidden=quickNote.hidden=!canOffer;
    progress.hidden=rating.hidden=!view||view.accountId===null;
    if(!progress.hidden){
      change(progress,'Обычные матчи: '+view.completed+' / '+view.expected);
      rating.hidden=view.rating===null;
      change(rating,rating.hidden?'':'Рейтинг (MMR): '+formatMmr.format(view.rating));
    }else{
      change(progress,'');change(rating,'');
    }
    timer.hidden=time===null;
    change(timer,time===null?'':time===0?'Время вышло. Проверяю статус…':'До конца подтверждения: '+time+' с');
    const blocked=!actionable();
    for(const action of [enqueue,ready,cancel,quick])
      action.setAttribute('aria-disabled',String(blocked||(action===ready&&time===0)));
    refresh.setAttribute('aria-disabled',String(Boolean(flight)));
    const copy={
      guest:'Войди в аккаунт, чтобы открыть рейтинговую дуэль.',
      ineligible:view?.completed===10?'Рейтинговая очередь пока недоступна для этого аккаунта.':
        'Для рейтинга нужно завершить 10 подходящих обычных матчей.',
      idle:view?.canEnroll?'Можно искать соперника. Соперник и старт подтверждаются сервером.':
        'Рейтинговая очередь пока недоступна для этого аккаунта.',
      searching:'Ищу соперника для рейтинговой дуэли…',
      ready_check:view?.ready?'Готовность подтверждена. Жду второго игрока…':'Соперник найден. Подтверди готовность.',
      starting:'Оба готовы. Жду подтверждения запуска от сервера…',
      running:arenaMount?'Дуэль началась. Игровое поле ниже.':'Локальная дуэль запущена; игровой экран ещё не подключён',
      saving:'Дуэль закончилась. Жду подтверждённый итог от сервера…',
      confirmed:'Сервер подтвердил итог локальной дуэли.',
      blocked:'Сервер ещё не подтвердил старт или итог. Новую дуэль пока нельзя начать.',
    };
    if(noticeUntil&&performance.now()>=noticeUntil)tell('');
    change(status,(flight?.kind==='write'?'Подтверждаю действие…':notice)||copy[state]||'Проверяю доступ к рейтингу…');
    if(focused&&panel.contains(focused)&&focused.hidden){
      const next=[ready,enqueue,cancel,login,refresh,heading].find(node=>!node.hidden&&!node.disabled&&node.getAttribute('aria-disabled')!=='true');
      next?.focus({preventScroll:true});
    }
  }

  function acknowledge(next,old,announce){
    view=next;readAt=performance.now();stale=false;
    const sameAccount=old?.accountId===next.accountId;
    if(announce)tell(announce,5000);
    else if(sameAccount&&old?.state==='ready_check'&&next.state==='searching')
      tell('Проверка готовности закончилась. Поиск продолжается.',5000);
    else if(sameAccount&&old?.state==='ready_check'&&next.state==='idle')
      tell('Дуэль не началась. Для новой попытки снова начни поиск.',6000);
    else if(!sameAccount||old?.state!==next.state||!noticeUntil)tell('');
  }

  async function request(end,body,{offer=false,announce=''}={}){
    const writing=body!==undefined;
    if(!visible()||flight?.kind==='write')return;
    if(writing){
      if(!actionable()||view.accountId===null)return;
      if(flight?.kind==='read'){flight.controller.abort();flight=null;}
    }else if(flight)return;
    const controller=new AbortController(), previous=view, revision=identityRevision;
    const stamp={kind:writing?'write':'read',controller};
    flight=stamp;
    const timerId=setTimeout(()=>controller.abort(),writing?6000:4500);
    const current=()=>flight===stamp&&identityRevision===revision;
    let reread=false,success=false,goQuick=false;
    draw();
    try{
      const response=await fetch('/ranked/'+end,{method:writing?'POST':'GET',credentials:'same-origin',
        cache:'no-store',redirect:'error',signal:controller.signal,...(writing?{
          headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(previous.accountId)},
          body:JSON.stringify(body),
        }:{})});
      if(!current())return;
      if(response.status===409||writing&&[401,403].includes(response.status)){
        reread=writing;
        tell('Действие не принято. Обновляю данные сервера…');
        stale=true;
        return;
      }
      if(!response.ok)throw Error('ranked_status_unavailable');
      const next=checkedView(await response.json());
      if(!current())return;
      if(writing&&next.accountId!==previous.accountId){
        reread=true;stale=true;view=null;tell('Аккаунт сменился. Проверяю заново…');return;
      }
      acknowledge(next,previous,announce);
      success=true;
      goQuick=offer&&next.state==='idle'&&next.accountId===previous.accountId;
    }catch{
      if(!current())return;
      stale=true;
      tell(writing?'Сервер не подтвердил действие. Сначала обнови статус.':
        'Не удалось получить статус рейтинга. Попробуй обновить.');
    }finally{
      clearTimeout(timerId);
      if(flight===stamp){
        flight=null;
        if(!visible())stale=true;
        draw();
        if((reread||deferredRead)&&visible()){
          deferredRead=false;
          void request('status',undefined,{announce:reread?'Показан актуальный статус с сервера.':''});
        }else if(success&&goQuick&&visible()&&!quickEntry.hidden&&!quickEntry.disabled){
          // This is navigation, not a click or admission to a Quick game.
          quickEntry.focus({preventScroll:true});
          quickEntry.scrollIntoView({block:'nearest',behavior:'instant'});
        }
      }
    }
  }

  function refreshIdentity(){
    identityRevision++;
    stale=true;view=null;tell('');
    if(flight?.kind==='write'){deferredRead=true;draw();return;}
    if(flight?.kind==='read'){flight.controller.abort();flight=null;}
    draw();
    if(visible())void request('status');
  }

  function cancelCurrent(offer=false){
    if(!actionable())return;
    if(view.state==='searching'){
      if(offer&&(view.offerQuickChoice!==true||quick.hidden))return;
      void request('cancel',{ticketId:view.ticketId},{offer,announce:'Поиск отменён.'});
    }else if(view.state==='ready_check'&&!offer){
      void request('cancel',{proposalId:view.proposalId},{announce:'Ты отказался от этой дуэли.'});
    }
  }

  refresh.addEventListener('click',()=>{if(!flight){tell('');void request('status');}});
  login.addEventListener('click',()=>{if(visible()&&!login.hidden&&!accountEntry.disabled)accountEntry.click();});
  enqueue.addEventListener('click',()=>{if(!enqueue.hidden&&actionable())void request('enqueue',{});});
  ready.addEventListener('click',()=>{
    if(!ready.hidden&&actionable()&&view.state==='ready_check'&&!view.ready&&displaySeconds()!==0)
      void request('ready',{proposalId:view.proposalId});
  });
  cancel.addEventListener('click',()=>cancelCurrent());
  quick.addEventListener('click',()=>cancelCurrent(true));
  panel.addEventListener('toggle',()=>{if(visible()&&(!view||stale))void request('status');});
  document.addEventListener('visibilitychange',()=>{
    if(visible()){
      deferredRead=false;
      if(flight?.kind==='write')deferredRead=true;
      else void request('status');
    }else stale=true;
  });
  window.addEventListener('pageshow',event=>{if(event.persisted&&visible())refreshIdentity();});
  window.addEventListener('focus',()=>{if(visible())void request('status');});
  window.addEventListener('message',event=>{
    const accountFrame=byId('shell-profile-frame');
    if(event.origin===location.origin&&event.source===accountFrame?.contentWindow&&event.data?.type==='snake-account-changed')
      refreshIdentity();
  });
  if(lobby)new MutationObserver(()=>{
    if(visible())void request('status');else stale=true;
  }).observe(lobby,{attributes:true,attributeFilter:['hidden']});
  // Read only. While waiting for two people to be ready, a 750 ms sample
  // is responsive enough without letting browser wall time decide expiry.
  window.setInterval(()=>{
    if(!visible())return;
    draw();
    if(!flight&&view&&inFlightPoll.has(view.state)&&(!stale||view.state==='ready_check'))void request('status');
  },750);
  draw();
  if(visible())void request('status');
}

const panel=byId('ranked-lobby');
if(panel)mountRankedLobby(panel);
