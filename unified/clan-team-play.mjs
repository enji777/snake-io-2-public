import {drawArena,drawFood,drawHead} from '/visual.js';

const endpoint='/clan-play/', hz=25,tickMs=1000/hz,liveGrace=1250;
const cupRounds={1:'Полуфинал 1',2:'Полуфинал 2',3:'Финал'};
const names={amber:'Янтарные',mint:'Мятные'},colors={amber:'#f6ac63',mint:'#7df0b6'};
const userId=n=>Number.isSafeInteger(n)&&n>0;
const nat=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const side=name=>Object.hasOwn(names,name);
const match=id=>typeof id==='string'&&/^clan_[a-f0-9]{64}$/.test(id);
const challengeId=id=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const seat=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const turn=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
const point=(p)=>Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&p[0]>=-64&&p[0]<=1088&&
  Number.isFinite(p[1])&&p[1]>=-64&&p[1]<=768;
const directions=new Map(Object.entries({
  ArrowUp:[0,-1],KeyW:[0,-1],ArrowDown:[0,1],KeyS:[0,1],
  ArrowLeft:[-1,0],KeyA:[-1,0],ArrowRight:[1,0],KeyD:[1,0],
}));

function scores(teams){
  if(!Array.isArray(teams)||teams.length!==2)return null;
  const seen=new Set(), totals={};
  for(const row of teams){
    if(!side(row?.team)||seen.has(row.team)||!nat(row.score,6000))return null;
    seen.add(row.team);totals[row.team]=row.score;
  }
  return totals;
}
const labels={win:'Твоя команда победила',loss:'Твоя команда проиграла',draw:'Ничья'};
const dateUTC=new Intl.DateTimeFormat('ru-RU',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
function checkedResult(result,team){
  const totals=scores(result?.teams);
  if(!totals||result.cause!=='time')return null;
  const winner=totals.amber===totals.mint?null:totals.amber>totals.mint?'amber':'mint';
  if(result.winner!==winner)return null;
  const outcome=winner===null?'draw':winner===team?'win':'loss';
  return {totals,outcome};
}
function checkedHistory(raw,owner){
  if(raw?.accountId!==owner)return null;
  const latest=raw.match;
  if(latest===null)return {match:null};
  if(!match(latest?.matchId)||!side(latest.team)||!nat(latest.playedAt,8_640_000_000_000_000))return null;
  const {playedAt,state}=latest;
  if(state==='aborted'&&latest.result===null)return {match:{state,playedAt,result:null}};
  if(state!=='finished')return null;
  const result=checkedResult(latest.result,latest.team);
  return result&&(latest.result.outcome===undefined||latest.result.outcome===result.outcome)?{match:{state,playedAt,result}}:null;
}
function checkedFrame(value,team,seatId){
  if(value?.mode!=='clan_scrimmage'||value.ruleVersion!=='clan-team-v1'||value.arena!=='night'||
    value.world?.width!==1024||value.world?.height!==704||!['countdown','active'].includes(value.phase)||
    !nat(value.activeTicks,3000)||value.activeTicks!==value.tick||!nat(value.activeTicksLeft,3000)||
    value.activeTicks+value.activeTicksLeft!==3000||!nat(value.countdownTicksLeft,75)||
    !Array.isArray(value.players)||value.players.length!==4||!Array.isArray(value.food)||value.food.length>120||
    !value.food.every(point))return null;
  const totals=scores(value.teams);
  if(!totals)return null;
  const ids=new Set(),counts={amber:0,mint:0},contribution={amber:0,mint:0},players=[];
  for(const p of value.players){
    if(!seat(p?.id)||ids.has(p.id)||!side(p.team)||p.boost!==false||p.bot||typeof p.alive!=='boolean'||
      !nat(p.ack)||!nat(p.foodContribution,3000)||!nat(p.bodySerial,15000)||
      !(p.respawnTicksLeft===null||nat(p.respawnTicksLeft,125))||!point([p.x,p.y])||
      !Number.isFinite(p.heading)||!Array.isArray(p.body)||p.body.length>108||!p.body.every(point))return null;
    ids.add(p.id);counts[p.team]++;contribution[p.team]+=p.foodContribution;
    const {id,team,alive,ack,bodySerial,respawnTicksLeft,x,y,heading,body}=p;
    players.push({id,team,alive,ack,bodySerial,respawnTicksLeft,x,y,heading,body});
  }
  if(counts.amber!==2||counts.mint!==2||contribution.amber!==totals.amber||contribution.mint!==totals.mint||
    !players.some(p=>p.id===seatId&&p.team===team))return null;
  const {phase,tick,activeTicksLeft,countdownTicksLeft,food}=value;
  return {phase,tick,activeTicksLeft,countdownTicksLeft,food,players,totals};
}
function cupAfterCopy(round,state,outcome,stage){
  if(!round)return '';
  if(state==='finished'){
    if(outcome==='win')return round===3?'Ты выиграл финал. Подтверждённый итог есть в сетке.':
      'Ты выиграл полуфинал. Состав финала можно проверить в сетке.';
    if(outcome==='loss')return round===3?'Финал завершён. Победителя можно посмотреть в сетке.':
      'Твой клан выбыл. Дальнейшие матчи видны в сетке.';
    if(outcome==='draw')return round===3?'Ничья в финале. Чемпион не определён.':
      'Ничья. Финалист этого полуфинала ещё не определён.';
  }
  if(state==='aborted')return round===3?'Матч прерван. Чемпион не определён.':
    'Матч прерван. Никто не прошёл дальше по этому результату.';
  if(['settling','blocked'].includes(state)&&['finish','abort'].includes(stage))
    return 'Итог кубка ещё не подтверждён. Победитель не определён.';
  return '';
}
function checkedState(raw,needLiveFrame=false,cupEnabled=false){
  if(!raw||(raw.accountId!==null&&!userId(raw.accountId)))return null;
  const {state,accountId}=raw;
  if(state==='guest'&&accountId===null)return {state:'no_match',accountId};
  if(state==='no_match')return {state,accountId};
  if(!userId(accountId)||!challengeId(raw.challengeId))return null;
  const {challengeId:proposal,team}=raw;
  const cupGame=raw.cupGame??null;
  if(cupGame!==null&&(!cupEnabled||!Number.isInteger(cupGame)||!Object.hasOwn(cupRounds,cupGame)))return null;
  if(state==='settling'||state==='blocked'){
    if(!match(raw.matchId)||!['start','finish','abort'].includes(raw.stage)||team!==undefined&&!side(team))return null;
    return {state,accountId,proposal,matchId:raw.matchId,stage:raw.stage,team,cupGame};
  }
  if(!side(team))return null;
  if(state==='aborted')return match(raw.matchId)?{state,accountId,proposal,matchId:raw.matchId,team,cupGame}:null;
  if(state==='ready_check'){
    const {readyCount,readyTotal,myReady,checking}=raw;
    if(readyTotal!==4||!nat(readyCount,4)||typeof myReady!=='boolean'||typeof checking!=='boolean'||
      myReady&&readyCount===0)return null;
    return {state,accountId,proposal,team,readyCount,myReady,checking,cupGame};
  }
  if(!match(raw.matchId)||needLiveFrame&&state==='running'&&!seat(raw.seatId)||
    needLiveFrame&&raw.seatId!==undefined&&!seat(raw.seatId))return null;
  // HTTP status intentionally strips seat IDs and bulky frames. Only the
  // signed live response can attach the local seat to simulation input.
  const common={state,accountId,proposal,team,cupGame,matchId:raw.matchId,seatId:needLiveFrame?raw.seatId:null};
  if(state==='running'){
    const frame=needLiveFrame?checkedFrame(raw.snapshot,team,raw.seatId):null;
    return needLiveFrame&&!frame?null:{...common,frame};
  }
  if(state==='finished'){
    const result=checkedResult(raw.result,team);
    return result&&raw.result.outcome===result.outcome?{...common,result}:null;
  }
  return null;
}

function mount(panel){
  const el=id=>document.getElementById(id);
  const cupEnabled=panel.hasAttribute('data-clan-team-cup-play'),cupNote=el('clan-team-play-cup-note');
  const title=el('clan-team-play-title'), status=el('clan-team-play-status'),count=el('clan-team-play-ready-count');
  const ready=el('clan-team-play-ready'),cancel=el('clan-team-play-cancel'),refresh=el('clan-team-play-refresh');
  const ownSide=el('clan-team-own-side'),hud=el('clan-team-hud'),amber=el('clan-team-amber-score'),mint=el('clan-team-mint-score');
  const timer=el('clan-team-time'),respawn=el('clan-team-respawn'),arena=el('clan-team-board'),board=el('clan-team-canvas');
  const help=el('clan-team-help'),end=el('clan-team-final'),endTitle=el('clan-team-final-title'),endScore=el('clan-team-final-score');
  const cupAfter=el('clan-team-cup-after'),cupCopy=el('clan-team-cup-after-copy'),cupJump=el('clan-team-cup-bracket-jump');
  const cupPanel=el('clan-cup');
  const bracketTarget=()=>{
    const target=el('clan-cup-bracket-title');
    return target&&!target.closest('[hidden]')?target:null;
  };
  const syncCupJump=()=>{cupJump.hidden=cupAfter.hidden||!bracketTarget();};
  if(cupPanel)new MutationObserver(syncCupJump).observe(cupPanel,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden']});
  cupJump.addEventListener('click',()=>{
    const target=bracketTarget();
    if(!target||cupAfter.hidden)return;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest'});
  });
  const history=panel.hasAttribute('data-clan-team-history')?el('clan-team-history'):null,historyRefresh=el('clan-team-history-refresh'),historyStatus=el('clan-team-history-status');
  const historyResult=el('clan-team-history-result'),historyTitle=el('clan-team-history-title'),historyScore=el('clan-team-history-score');
  const historyDate=el('clan-team-history-date');
  let historyFlight=null;
  const lobby=el('lobby'),g=board.getContext('2d',{alpha:false}),grid=document.createElement('canvas'),food=document.createElement('canvas');
  grid.width=food.width=1024;grid.height=food.height=704;
  const grid2d=grid.getContext('2d'),food2d=food.getContext('2d');
  if(grid2d)drawArena(grid2d,1024,704,'night');
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  let account=null,view=null,readFlight=null,writeFlight=null,source=null,scope=0,stale=true,notice='',deferredRead=false;
  let frame=null,oldFrame=null,lastAdvance=-Infinity,lastSample=-Infinity,streamLive=false,connectError=false,finished=null;
  let raf=0,resize=true,painted=null,foodAt=null,lastPoll=-Infinity;
  let seq=0,pointer=null,queueAngle=null,lastAngle=null,sentAt=-Infinity,sendTimer=0,inputFlight=null,inputEpoch=0,inputBlockedTick=-1;
  const keys=new Set();
  const shown=()=>!document.hidden&&!lobby?.hidden;
  const fresh=(now=performance.now())=>streamLive&&now-lastAdvance<liveGrace;
  const setText=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
  const muted=(node,value)=>node.setAttribute('aria-disabled',String(Boolean(value)));
  const mayRespond=(action)=>shown()&&view?.state==='ready_check'&&!stale&&!writeFlight&&
    (action==='cancel'?view.myReady:!view.myReady&&!view.checking);
  const ownPlayer=()=>frame?.players.find(p=>p.id===view?.seatId);
  const canSteer=()=>shown()&&g&&view?.state==='running'&&frame?.phase==='active'&&
    ownPlayer()?.alive===true&&fresh()&&frame.tick>inputBlockedTick;

  function stopSteering(){
    inputEpoch++;keys.clear();queueAngle=null;lastAngle=null;
    clearTimeout(sendTimer);sendTimer=0;
    if(pointer!==null&&board.hasPointerCapture?.(pointer)){
      try{board.releasePointerCapture(pointer);}catch{}
    }
    pointer=null;
  }
  function stopSource(){source?.close();source=null;streamLive=false;}
  function resetMatch(){
    stopSource();stopSteering();inputFlight?.abort();inputFlight=null;
    frame=null;oldFrame=null;lastAdvance=lastSample=-Infinity;connectError=false;
    finished=null;seq=0;inputBlockedTick=-1;painted=null;foodAt=null;notice='';
  }

  function draw(now=performance.now()){
    const pre=view?.state==='ready_check';
    const playing=view?.state==='running';
    const cupGame=view?.cupGame??null;
    const focused=document.activeElement,wasShown=!panel.hidden;
    panel.hidden=!(pre||playing||finished||['settling','blocked','aborted'].includes(view?.state));
    setText(title,cupGame===null?'Клановый матч · 2 на 2':'Матч кубка · '+cupRounds[cupGame]);
    cupNote.hidden=cupGame===null||!pre;
    setText(ready,cupGame===null?'Я готов':'Я готов к матчу кубка');
    count.hidden=!pre;
    setText(count,pre?'Готовы: '+view.readyCount+' / 4':'');
    ownSide.hidden=!(view?.team||finished?.team);
    setText(ownSide,ownSide.hidden?'':'Твоя команда: '+names[view?.team??finished.team]);
    ready.hidden=!pre||view.myReady;
    cancel.hidden=!pre||!view.myReady;
    muted(ready,!mayRespond('ready'));muted(cancel,!mayRespond('cancel'));muted(refresh,readFlight||writeFlight);
    arena.hidden=!playing||!frame;help.hidden=arena.hidden;
    const totals=finished?.result.totals??(playing?frame?.totals:null);
    hud.hidden=!totals;
    setText(amber,String(totals?.amber??0));setText(mint,String(totals?.mint??0));
    timer.hidden=!playing||!frame;
    setText(timer,timer.hidden?'':frame.phase==='countdown'?'Начало через '+Math.ceil(frame.countdownTicksLeft/hz)+' с':
      'Осталось '+Math.ceil(frame.activeTicksLeft/hz)+' с');
    const own=ownPlayer();
    respawn.hidden=timer.hidden||frame.phase!=='active'||own?.alive!==false||own.respawnTicksLeft===null;
    setText(respawn,respawn.hidden?'':own.respawnTicksLeft===0?'Ждём свободное место для возвращения…':
      'Возвращение через '+Math.ceil(own.respawnTicksLeft/hz)+' с');
    end.hidden=!finished;
    if(finished){
      setText(endTitle,labels[finished.result.outcome]);
      setText(endScore,'Янтарные: '+finished.result.totals.amber+' · Мятные: '+finished.result.totals.mint);
    }else{
      setText(endTitle,'');setText(endScore,'');
    }
    const guidance=cupAfterCopy(cupGame,finished?'finished':view?.state,finished?.result.outcome,view?.stage);
    cupAfter.hidden=!guidance;setText(cupCopy,guidance);syncCupJump();
    setText(status,notice||(finished?'Матч закончен. Итог подтверждён сервером.':
      pre?(view.checking?'Составы проверяются. Ждём подтверждения старта…':
        view.myReady?'Твоя готовность подтверждена. Ждём остальных игроков.':
        cupGame===null?'Подтверди, что готов начать матч.':'Подтверди участие именно в матче кубка. Согласие капитанов не заменяет твою готовность.'):
      view?.state==='aborted'?'Матч прерван, результат не засчитан':
      view?.state==='blocked'?'Не удалось подтвердить состояние матча. Попробуй обновить статус.':
      view?.state==='settling'?(view.stage==='start'?'Сохраняю старт матча…':
        view.stage==='finish'?'Сохраняю итог. Счёт ещё не подтверждён.':'Проверяю состояние прерванного матча…'):
      playing?(connectError||frame&&!fresh(now)?'Связь прервалась. Жду новые данные сервера…':
        !frame?'Подключаюсь к клановому матчу…':frame.phase==='countdown'?
          'Все четверо готовы. Скоро начнётся матч.':'Матч идёт. Собирай огоньки для своей команды.'):''));
    if(wasShown&&!panel.hidden&&panel.contains(focused)&&focused.closest('[hidden]')&&shown()){
      const target=finished?endTitle:[cancel,ready,refresh,title].find(n=>!n.hidden&&n.getAttribute('aria-disabled')!=='true');
      target?.focus({preventScroll:true});
    }
  }

  function install(dto,live=false){
    if(dto.accountId!==account){
      if(live)return;
      account=dto.accountId;resetHistory(true);resetMatch();view=null;
    }
    if(dto.state==='no_match'){
      if(live&&view?.state==='running'&&!finished){
        streamLive=false;connectError=true;stopSteering();draw();return;
      }
      if(!finished){resetMatch();view=dto;}
      draw();return;
    }
    if(view?.proposal&&view.proposal!==dto.proposal){
      if(live)return;
      resetMatch();view=null;
    }
    // The same friendly challenge may gain or lose an eligible cup slot
    // before start. Do not retain local readiness or admit by fallback.
    if(view?.proposal===dto.proposal&&view.cupGame!==dto.cupGame){
      if(live||view.matchId)return;
      resetMatch();view=null;
    }
    if(view?.matchId&&dto.matchId&&
      (dto.matchId!==view.matchId||view.team&&dto.team&&dto.team!==view.team||
        view.seatId&&dto.seatId&&dto.seatId!==view.seatId))return;
    if(view?.state==='aborted')return;
    if(dto.state==='ready_check'){
      if(view?.matchId||finished)return;
      view=dto;draw();return;
    }
    if(dto.state==='settling'||dto.state==='blocked'||dto.state==='aborted'){
      if(finished||dto.stage==='start'&&['running','finished'].includes(view?.state)||
        dto.stage==='start'&&['finish','abort'].includes(view?.stage))return;
      notice='';stopSteering();inputFlight?.abort();inputFlight=null;
      view={...dto,team:dto.team??view?.team,seatId:view?.seatId??null};
      if(dto.state==='aborted')stopSource();
      draw();return;
    }
    if(dto.state==='finished'){
      if(finished)return;
      const focus=board===document.activeElement;
      finished=dto;notice='';stopSource();stopSteering();view=dto;draw();
      if(focus&&shown())endTitle.focus({preventScroll:true});
      return;
    }
    if(finished||['finish','abort'].includes(view?.stage))return;
    view={...dto,seatId:dto.seatId??view?.seatId??null};
    if(live&&dto.frame){
      const next=dto.frame,now=performance.now();
      if(frame&&(next.tick<frame.tick||frame.phase==='active'&&next.phase==='countdown'||
        frame.phase==='countdown'&&next.phase==='countdown'&&next.countdownTicksLeft>frame.countdownTicksLeft))return;
      const advanced=!frame||next.tick>frame.tick||next.phase!==frame.phase||next.countdownTicksLeft<frame.countdownTicksLeft;
      if(!advanced)return;
      const reconnect=!fresh(now);
      oldFrame=reconnect?null:frame;
      frame=next;lastAdvance=lastSample=now;streamLive=true;connectError=false;
      seq=Math.max(seq,ownPlayer()?.ack??0);
      if(!ownPlayer()?.alive)stopSteering();
      notice='';kick();
    }else if(!source){
      openSource();
    }
    draw();
  }

  function openSource(){
    if(!userId(account)||source||!view?.matchId||typeof EventSource!=='function')return;
    const owner=account,current=new EventSource(endpoint+'live');
    source=current;
    current.addEventListener('state',event=>{
      if(source!==current||account!==owner)return;
      let wire;
      try{wire=JSON.parse(event.data);}catch{return;}
      if(wire?.accountId!==owner){
        if(wire&&Object.hasOwn(wire,'accountId')){
          clearIdentity();void query();
        }
        return;
      }
      const dto=checkedState(wire,true,cupEnabled);
      if(dto)install(dto,true);
    });
    current.addEventListener('error',()=>{
      if(source!==current)return;
      if(current.readyState===EventSource.CLOSED){current.close();source=null;}
      streamLive=false;connectError=true;stopSteering();draw();
    });
  }

  function setHistory(latest=null,status=''){
    if(!history)return;
    historyResult.hidden=!latest;
    historyScore.hidden=!latest?.result;
    setText(historyStatus,status);
    setText(historyTitle,!latest?'':latest.state==='aborted'?'Матч прерван, результат не засчитан':
      labels[latest.result.outcome]);
    setText(historyScore,!latest?.result?'':'Янтарные: '+latest.result.totals.amber+' · Мятные: '+latest.result.totals.mint);
    setText(historyDate,!latest?'':dateUTC.format(latest.playedAt)+' UTC');
  }
  function stopHistory(){
    historyFlight?.abort();historyFlight=null;if(history)muted(historyRefresh,false);
  }
  function resetHistory(identityChanged=false){
    if(!history)return;
    stopHistory();
    if(identityChanged){history.open=false;history.hidden=!userId(account);}
    setHistory();
  }
  async function readHistory(){
    if(!history||!shown()||history.hidden||!history.open||!userId(account)||historyFlight)return;
    const controller=new AbortController(),owner=account,token=scope;
    historyFlight=controller;muted(historyRefresh,true);setHistory(null,'Загружаю итог последнего боя…');
    const current=()=>historyFlight===controller&&account===owner&&scope===token&&history.open&&shown();
    const timeout=setTimeout(()=>controller.abort(),4500);
    try{
      const answer=await fetch(endpoint+'history',{credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'X-Snake-Account-Id':String(owner)}});
      if(!current())return;
      if([401,403,409].includes(answer.status)){clearIdentity();void query();return;}
      if(!answer.ok)throw Error('clan_play_history_unavailable');
      const raw=await answer.json();
      if(!current())return;
      if(raw&&Object.hasOwn(raw,'accountId')&&raw.accountId!==owner){clearIdentity();void query();return;}
      const dto=checkedHistory(raw,owner);
      if(!dto)throw Error('clan_play_history_invalid');
      setHistory(dto.match,dto.match?'Итог загружен.':'Завершённых боёв пока нет.');
    }catch{
      if(current())setHistory(null,'Не удалось загрузить итог. Нажми «Обновить итог».');
    }finally{
      clearTimeout(timeout);
      if(historyFlight===controller){historyFlight=null;muted(historyRefresh,false);}
    }
  }
  history?.addEventListener('toggle',()=>{
    if(history.open)void readHistory();
    else resetHistory();
  });
  if(history)historyRefresh.addEventListener('click',()=>void readHistory());

  function clearIdentity(){
    scope++;readFlight?.abort();readFlight=null;writeFlight?.abort();writeFlight=null;
    account=null;view=null;stale=true;deferredRead=false;resetHistory(true);resetMatch();draw();
  }
  async function query(){
    if(!shown()||readFlight)return;
    if(writeFlight){deferredRead=true;return;}
    const controller=new AbortController(),token=scope;
    readFlight=controller;lastPoll=performance.now();draw();
    const timeout=setTimeout(()=>controller.abort(),4500);
    try{
      const answer=await fetch(endpoint+'status',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
      if(readFlight!==controller||token!==scope)return;
      if(answer.status===401||answer.status===403){clearIdentity();return;}
      if(!answer.ok)throw Error('clan_play_unavailable');
      const dto=checkedState(await answer.json(),false,cupEnabled);
      if(readFlight!==controller||token!==scope)return;
      if(!dto)throw Error('clan_play_invalid_state');
      if(stale||view?.state!==dto.state)notice='';
      stale=false;install(dto);
    }catch{
      if(readFlight!==controller||token!==scope)return;
      if(view?.state==='ready_check'){
        stale=true;notice='Не удалось обновить готовность. Попробуй обновить статус.';
      }
    }finally{
      clearTimeout(timeout);
      if(readFlight===controller){readFlight=null;draw();}
    }
  }
  async function respond(action){
    if(!mayRespond(action))return;
    readFlight?.abort();readFlight=null;
    const controller=new AbortController(),token=scope,self=account,proposal=view.proposal,cupGame=view.cupGame;
    const target=cupGame===null?{challengeId:proposal}:{challengeId:proposal,cupGame};
    writeFlight=controller;notice='Подтверждаю действие…';draw();
    const timeout=setTimeout(()=>controller.abort(),6000);
    try{
      const answer=await fetch(endpoint+action,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(self)},
        body:JSON.stringify(target)});
      if(writeFlight!==controller||token!==scope)return;
      if([401,403,409].includes(answer.status)){
        stale=true;notice='Действие не принято. Проверяю текущий статус.';deferredRead=true;return;
      }
      if(!answer.ok)throw Error('clan_play_unconfirmed');
      const dto=checkedState(await answer.json(),false,cupEnabled);
      if(writeFlight!==controller||token!==scope)return;
      if(!dto||dto.accountId!==self||dto.proposal!==proposal||dto.cupGame!==cupGame){
        stale=true;notice='Обновляю данные матча…';deferredRead=true;return;
      }
      stale=false;notice='';install(dto);
    }catch{
      if(writeFlight===controller&&token===scope){
        stale=true;notice='Сервер не подтвердил действие. Сначала обнови статус.';
      }
    }finally{
      clearTimeout(timeout);
      if(writeFlight===controller){
        writeFlight=null;draw();
        if(deferredRead&&shown()){deferredRead=false;void query();}
      }
    }
  }

  ready.addEventListener('click',()=>void respond('ready'));
  cancel.addEventListener('click',()=>void respond('cancel'));
  refresh.addEventListener('click',()=>{
    if(connectError&&view?.state==='running'){stopSource();openSource();}
    void query();
  });

  function aim(angle){
    if(!canSteer())return;
    if(lastAngle!==null&&Math.abs(turn(lastAngle,angle))<.007){queueAngle=null;return;}
    queueAngle=angle;void pump();
  }
  async function pump(){
    if(inputFlight||sendTimer||queueAngle===null)return;
    if(!canSteer()){queueAngle=null;return;}
    const now=performance.now(),delay=52-(now-sentAt);
    if(delay>0){sendTimer=setTimeout(()=>{sendTimer=0;void pump();},Math.ceil(delay));return;}
    const angle=queueAngle;queueAngle=null;lastAngle=angle;sentAt=now;
    const controller=new AbortController(),epoch=inputEpoch,local=view.matchId,self=account;
    const timeout=setTimeout(()=>controller.abort(),1800);
    inputFlight=controller;
    try{
      const answer=await fetch(endpoint+'input',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(self)},
        body:JSON.stringify({matchId:local,seq:++seq,angle})});
      if(!answer.ok&&inputFlight===controller&&epoch===inputEpoch&&self===account){
        queueAngle=null;lastAngle=null;inputBlockedTick=frame?.tick??-1;
        if(answer.status===401||answer.status===403){clearIdentity();void query();}
      }
    }catch{
      if(inputFlight===controller&&epoch===inputEpoch&&self===account){
        queueAngle=null;lastAngle=null;inputBlockedTick=frame?.tick??-1;
      }
    }finally{
      clearTimeout(timeout);
      if(inputFlight===controller){inputFlight=null;if(queueAngle!==null)void pump();}
    }
  }
  function pointerAim(event){
    const rect=board.getBoundingClientRect(),p=ownPlayer();
    if(!p||rect.width<=0||rect.height<=0)return;
    const x=clamp((event.clientX-rect.left)/rect.width,0,1)*1024;
    const y=clamp((event.clientY-rect.top)/rect.height,0,1)*704;
    if(Math.hypot(x-p.x,y-p.y)>=6)aim(Math.atan2(y-p.y,x-p.x));
  }
  board.addEventListener('pointerdown',event=>{
    if(!canSteer()||event.button!==0||pointer!==null)return;
    event.preventDefault();board.focus({preventScroll:true});pointer=event.pointerId;keys.clear();
    try{board.setPointerCapture(pointer);}catch{}
    pointerAim(event);
  });
  board.addEventListener('pointermove',event=>{
    if(!canSteer()||event.pointerId!==pointer&&event.pointerType!=='mouse')return;
    keys.clear();pointerAim(event);
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture'])board.addEventListener(type,event=>{
    if(event.pointerId===pointer)pointer=null;
  });
  function keyAim(){
    let x=0,y=0;
    for(const key of keys){const [dx,dy]=directions.get(key);x+=dx;y+=dy;}
    if(x||y)aim(Math.atan2(y,x));
  }
  board.addEventListener('keydown',event=>{
    if(!canSteer()||!directions.has(event.code)||event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return;
    event.preventDefault();
    if(!event.repeat){keys.add(event.code);keyAim();}
  });
  board.addEventListener('keyup',event=>{
    if(keys.delete(event.code)&&canSteer()){event.preventDefault();keyAim();}
  });
  board.addEventListener('blur',stopSteering);
  window.addEventListener('blur',stopSteering);
  document.addEventListener('visibilitychange',()=>{
    stopSteering();
    if(shown()){resize=true;void query();kick();}
    else if(history?.open){history.open=false;resetHistory();}
  });
  window.addEventListener('focus',()=>{if(shown())void query();});
  window.addEventListener('pagehide',clearIdentity);
  window.addEventListener('pageshow',event=>{if(event.persisted){clearIdentity();void query();}});
  window.addEventListener('message',event=>{
    const accountFrame=el('shell-profile-frame');
    if(event.origin===location.origin&&event.source===accountFrame?.contentWindow&&event.data?.type==='snake-account-changed'){
      clearIdentity();void query();
    }
  });
  if(lobby)new MutationObserver(()=>{
    if(shown()){void query();kick();}
    else{
      stopSteering();
      if(history?.open){history.open=false;resetHistory();}
    }
  }).observe(lobby,{attributes:true,attributeFilter:['hidden']});

  function kick(){if(!raf&&shown()&&frame&&g&&view?.state==='running')raf=requestAnimationFrame(paint);}
  function paint(now){
    raf=0;
    if(!shown()||!frame||!g||!grid2d||!food2d||view?.state!=='running')return;
    if(!fresh(now)&&(keys.size||queueAngle!==null||pointer!==null))stopSteering();
    if(resize){
      const w=Math.min(1600,Math.max(1,Math.round(board.clientWidth*clamp(window.devicePixelRatio||1,1,2))));
      board.width=w;board.height=Math.max(1,Math.round(w*704/1024));resize=false;painted=null;
    }
    const mix=oldFrame&&!reduced.matches?clamp((now-lastSample)/tickMs,0,1):1;
    if(frame!==painted||mix<1){
      paintBoard(mix);
      if(mix===1)painted=frame;
    }
    draw(now);
    if(fresh(now)||mix<1)kick();
  }
  function paintBoard(mix){
    const pellets=frame.food;
    if(!foodAt||pellets.length!==foodAt.length||pellets.some((p,i)=>p[0]!==foodAt[i][0]||p[1]!==foodAt[i][1])){
      drawFood(food2d,pellets,1024,704);foodAt=pellets;
    }
    g.setTransform(board.width/1024,0,0,board.height/704,0,0);
    g.drawImage(grid,0,0);g.drawImage(food,0,0);g.lineJoin='round';g.lineCap='round';
    const players=frame.players.slice().sort((a,b)=>Number(a.id===view.seatId)-Number(b.id===view.seatId));
    for(const p of players){
      if(!p.alive)continue;
      const previous=mix<1?oldFrame.players.find(x=>x.id===p.id&&x.alive&&p.bodySerial>=x.bodySerial&&p.bodySerial-x.bodySerial<9):null;
      const x=previous?previous.x+(p.x-previous.x)*mix:p.x,y=previous?previous.y+(p.y-previous.y)*mix:p.y;
      const angle=previous?previous.heading+turn(previous.heading,p.heading)*mix:p.heading;
      const shift=previous?p.bodySerial-previous.bodySerial:0,color=colors[p.team];
      g.beginPath();g.moveTo(x,y);
      for(let i=0;i<p.body.length;i++){
        const [tx,ty]=p.body[i],prior=previous?.body[i-shift];
        if(previous){const px=prior?.[0]??previous.x,py=prior?.[1]??previous.y;g.lineTo(px+(tx-px)*mix,py+(ty-py)*mix);}
        else g.lineTo(tx,ty);
      }
      g.strokeStyle='#25334c';g.lineWidth=20;g.stroke();
      g.strokeStyle=color;g.lineWidth=14;g.stroke();
      drawHead(g,{x,y,heading:angle,color,own:p.id===view.seatId,shield:false,boost:false,arena:'night'},reduced.matches);
    }
  }

  if(typeof ResizeObserver==='function')new ResizeObserver(()=>{resize=true;kick();}).observe(board);
  window.addEventListener('resize',()=>{resize=true;kick();});
  setInterval(()=>{
    if(!shown()||!userId(account)||writeFlight||readFlight)return;
    const waiting=['ready_check','settling'].includes(view?.state),active=view?.state==='running';
    if(active&&fresh())return; // do not duplicate an active SSE feed with polling
    if(performance.now()-lastPoll>(waiting?700:active?2200:5000))void query();
  },750);
  draw();void query();
}
const panel=document.getElementById('clan-team-play');
if(panel)mount(panel);
