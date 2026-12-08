import {drawArena,drawFood,drawHead} from '/visual.js';

const hz=25,stepMs=1000/hz,liveGrace=1250,networkTimeout=1800;
const stateNames=new Set(['idle','running','settling','confirmed','blocked']);
const openings=new Set(['running','settling','saving','confirmed','needs_settlement','settlement_unconfirmed']);
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const natural=(x,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=0&&x<=max;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const angleDelta=(from,to)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));
const outcomes={win:'Победа',loss:'Поражение',draw:'Ничья',void:'Дуэль отменена',aborted:'Техническая отмена'};
const directions=new Map(Object.entries({
  ArrowUp:[0,-1],KeyW:[0,-1],ArrowDown:[0,1],KeyS:[0,1],
  ArrowLeft:[-1,0],KeyA:[-1,0],ArrowRight:[1,0],KeyD:[1,0],
}));

function coordinates(point,w,h){
  return Array.isArray(point)&&point.length===2&&Number.isFinite(point[0])&&point[0]>=-64&&point[0]<=w+64&&
    Number.isFinite(point[1])&&point[1]>=-64&&point[1]<=h+64;
}
function checkedFrame(value,seatId){
  const w=value?.world?.width,h=value?.world?.height;
  if(value?.arena!=='night'||value.mode!=='ranked_duel'||value.ruleVersion!=='ranked-duel-v1'||w!==1024||h!==704||
    !['countdown','active','finished'].includes(value.phase)||!natural(value.tick,1500)||
    !natural(value.activeTicksLeft,1500)||!natural(value.countdownTicksLeft,75)||
    !Array.isArray(value.food)||value.food.length>120||!value.food.every(point=>coordinates(point,w,h))||
    !Array.isArray(value.players)||value.players.length!==2)return null;
  const seen=new Set(),players=[];
  for(const p of value.players){
    if(!id(p?.id)||seen.has(p.id)||p.bot||p.boost!==false||typeof p.alive!=='boolean'||!natural(p.score,1500)||
      !natural(p.ack)||!natural(p.bodySerial,1500*5)||!coordinates([p.x,p.y],w,h)||
      !Number.isFinite(p.heading)||typeof p.color!=='string'||!/^#[A-Fa-f0-9]{6}$/.test(p.color)||
      !Array.isArray(p.body)||p.body.length>108||!p.body.every(point=>coordinates(point,w,h)))return null;
    seen.add(p.id);
    players.push({id:p.id,alive:p.alive,score:p.score,ack:p.ack,bodySerial:p.bodySerial,
      x:p.x,y:p.y,heading:p.heading,color:p.color,body:p.body});
  }
  if(!seen.has(seatId))return null;
  return {phase:value.phase,tick:value.tick,activeTicksLeft:value.activeTicksLeft,
    countdownTicksLeft:value.countdownTicksLeft,food:value.food,players};
}
function checkedResult(value){
  if(!value||!Object.hasOwn(outcomes,value.outcome)||typeof value.cause!=='string')return null;
  if(['win','loss','draw'].includes(value.outcome)){
    if(!Number.isSafeInteger(value.delta)||Math.abs(value.delta)>24||!Number.isSafeInteger(value.ratingAfter))return null;
  }else if(value.delta!=null||value.ratingAfter!=null)return null;
  return {outcome:value.outcome,cause:value.cause,delta:value.delta??null,ratingAfter:value.ratingAfter??null};
}

/** Mount once and accept only server-verified lobby projections via sync(). */
export function mountRankedArena(){
  const el=id=>document.getElementById(id);
  const section=el('ranked-arena'),board=el('ranked-canvas');
  if(!section||!board)return Object.freeze({sync(){}});
  const sectionTitle=el('ranked-arena-title'),status=el('ranked-arena-status'),arena=el('ranked-arena-board');
  const hud=el('ranked-arena-hud'), ownScore=el('ranked-arena-score'),opponentScore=el('ranked-arena-opponent-score');
  const timer=el('ranked-arena-time'),help=el('ranked-arena-help'),leave=el('ranked-arena-leave');
  const reconnect=el('ranked-arena-reconnect'),leaveModal=el('ranked-arena-leave-dialog');
  const final=el('ranked-arena-final'),finalTitle=el('ranked-arena-final-title');
  const finalDetail=el('ranked-arena-final-detail'),finalRating=el('ranked-arena-final-rating');
  const lobby=el('lobby');
  const g=board.getContext('2d',{alpha:false}),grid=document.createElement('canvas'),pellets=document.createElement('canvas');
  grid.width=pellets.width=1024;grid.height=pellets.height=704;
  const grid2d=grid.getContext('2d'),pellet2d=pellets.getContext('2d');
  if(grid2d)drawArena(grid2d,1024,704,'night');
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  const fmt=new Intl.NumberFormat('ru');
  const runState=()=>phase==='running'&&frame?.phase==='active';
  const visible=()=>!document.hidden&&!section.hidden&&!lobby?.hidden;
  const fresh=(at=performance.now())=>streamLive&&at-lastAdvance<liveGrace;
  const message=(node,text)=>{if(node.textContent!==text)node.textContent=text;};
  let source=null,accountId=null,lobbyView=null,rejectedView=null,matchId=null,seatId=null,phase='idle';
  let frame=null,previous=null,receivedAt=0,lastAdvance=-Infinity,streamLive=false,result=null,connectError=false;
  let previousFood=null,resize=true,raf=0,paintedFrame=null;
  let seq=0,queueAngle=null,lastSentAngle=null,lastSendAt=-Infinity,sendTimer=0,inputFlight=null,leaveFlight=null;
  let leaveAsk=null,inputEpoch=0,notice='',holdLeave=false,leaveUnknown=false,holdLeaveTick=-1,lastInputBlockTick=-1;
  let pointer=null;
  const keys=new Set();
  let reviewMount=null;
  function syncReview(){
    reviewMount?.sync(result&&['win','loss','draw'].includes(result.outcome)?
      {accountId,matchId,outcome:result.outcome}:null);
  }
  if(el('ranked-review'))void import('/ranked-review.mjs').then(({mountRankedReview})=>{
    reviewMount=mountRankedReview();syncReview();
  }).catch(()=>{});


  function cancelLeave(restore=false){
    leaveAsk=null;
    if(leaveModal.open)leaveModal.close();
    if(restore&&visible()&&!leave.hidden)leave.focus({preventScroll:true});
  }
  function stopSteering(){
    inputEpoch++;
    keys.clear();
    if(pointer!==null&&board.hasPointerCapture?.(pointer)){
      try{board.releasePointerCapture(pointer);}catch{}
    }
    pointer=null;queueAngle=null;lastSentAngle=null;
    clearTimeout(sendTimer);sendTimer=0;
  }
  function stopSource(){
    source?.close();source=null;streamLive=false;
  }
  function clearMatch(){
    stopSource();stopSteering();cancelLeave();
    inputFlight?.abort();inputFlight=null;leaveFlight?.abort();leaveFlight=null;
    matchId=null;seatId=null;phase='idle';frame=null;previous=null;receivedAt=0;lastAdvance=-Infinity;
    result=null;notice='';connectError=false;seq=0;holdLeave=false;leaveUnknown=false;holdLeaveTick=-1;lastInputBlockTick=-1;
    previousFood=null;paintedFrame=null;syncReview();
  }
  function updateHud(now=performance.now()){
    const showBoard=frame!==null&&['running','settling'].includes(phase);
    arena.hidden=!showBoard;
    help.hidden=!showBoard;
    hud.hidden=phase!=='running'||frame===null;
    const canLeave=phase==='running'&&frame!==null&&fresh(now)&&!holdLeave;
    leave.hidden=phase!=='running'||frame===null;
    leave.setAttribute('aria-disabled',String(!canLeave||Boolean(leaveFlight)));
    const offerReconnect=accountId!==null&&connectError&&phase!=='confirmed';
    reconnect.hidden=!offerReconnect;
    final.hidden=phase!=='confirmed'||result===null;
    if(!hud.hidden){
      const own=frame.players.find(x=>x.id===seatId),other=frame.players.find(x=>x.id!==seatId);
      message(ownScore,String(own.score));message(opponentScore,String(other.score));
      message(timer,frame.phase==='countdown'?'Старт через '+Math.ceil(frame.countdownTicksLeft/hz)+' с':
        'Осталось '+Math.ceil(frame.activeTicksLeft/hz)+' с');
    }
    let text='';
    if(!g)text='Браузер не смог открыть игровое поле.';
    else if(phase==='confirmed')text='Сервер подтвердил итог дуэли.';
    else if(phase==='settling')text='Дуэль закончилась. Сервер сохраняет итог…';
    else if(phase==='blocked')text='Сервер не подтвердил старт или итог. Результат пока не показан.';
    else if(notice)text=notice;
    else if(connectError||phase==='running'&&frame&&!fresh(now))text='Связь с дуэлью потеряна. Жду новые данные сервера…';
    else if(!frame)text='Подключаюсь к рейтинговой дуэли…';
    else if(frame.phase==='countdown')text='Оба игрока готовы. Сейчас начнётся дуэль.';
    else if(frame.phase==='active')text='Дуэль идёт. Чтобы победить, останься в живых или набери больше очков.';
    else text='Жду итог дуэли от сервера…';
    message(status,text);
  }

  function resultDetail(value){
    switch(value.cause){
      case 'eliminated': return value.outcome==='win'?'Твоя змейка осталась в живых.':'Твоя змейка выбыла.';
      case 'simultaneous_death': return 'Обе змейки выбыли одновременно.';
      case 'time': return 'Время закончилось. Итог определён по счёту.';
      case 'forfeit_leave': return value.outcome==='loss'?'Ты вышел из начавшейся дуэли.':'Соперник вышел из начавшейся дуэли.';
      case 'forfeit_disconnect': return value.outcome==='loss'?'Твоё окно переподключения истекло.':'Окно переподключения соперника истекло.';
      case 'double_disconnect_void': return 'Оба игрока потеряли связь. Рейтинг не изменился.';
      case 'technical_abort': return 'Дуэль отменена по технической причине. Рейтинг не изменился.';
      default: return value.delta===null?'Рейтинг не изменился.':'Показан подтверждённый итог сервера.';
    }
  }

  function paintFinal(value){
    const focusArena=[board,leave,reconnect].includes(document.activeElement)||leaveModal.contains(document.activeElement);
    result=value;phase='confirmed';notice='';stopSteering();cancelLeave();
    syncReview();
    message(finalTitle,outcomes[value.outcome]);
    message(finalDetail,resultDetail(value));
    finalRating.hidden=value.ratingAfter===null;
    message(finalRating,value.ratingAfter===null?'':'MMR: '+(value.delta>0?'+':'')+fmt.format(value.delta)+' · Рейтинг: '+fmt.format(value.ratingAfter));
    updateHud();
    if(focusArena&&visible())finalTitle.focus({preventScroll:true});
  }

  function accept(event,current,scope){
    if(current!==source||scope!==accountId)return;
    let value;
    try{value=JSON.parse(event.data);}catch{return;}
    if(!value||value.accountId!==scope){
      if(value&&Object.hasOwn(value,'accountId')){
        rejectedView=lobbyView;clearMatch();connectError=false;
        notice='Аккаунт изменился. Обнови статус рейтинга.';
        updateHud();
      }
      return;
    }
    if(!stateNames.has(value.state))return;
    if(value.state==='idle'){
      if(!matchId)return;
      phase='blocked';frame=null;stopSteering();cancelLeave();
      updateHud();
      return;
    }
    if(value.state==='blocked'&&!value.matchId&&!matchId){
      phase='blocked';stopSteering();cancelLeave();updateHud();return;
    }
    if(!id(value.matchId)||matchId!==null&&value.matchId!==matchId)return;
    if(value.state==='confirmed'){
      const verified=checkedResult(value.result);
      if(!verified)return;
      matchId=value.matchId;
      paintFinal(verified);stopSource();
      return;
    }
    if(value.state==='settling'||value.state==='blocked'){
      matchId=value.matchId;phase=value.state;stopSteering();cancelLeave();
      updateHud();
      return;
    }
    if(!id(value.seatId)||seatId!==null&&seatId!==value.seatId||['settling','confirmed'].includes(phase))return;
    const checked=checkedFrame(value.snapshot,value.seatId);
    if(!checked||frame&&checked.tick<frame.tick||
      frame?.phase==='active'&&checked.phase==='countdown'||
      frame?.phase==='countdown'&&checked.phase==='countdown'&&checked.countdownTicksLeft>frame.countdownTicksLeft)return;
    const now=performance.now();
    const advanced=!frame||checked.tick>frame.tick||checked.phase!==frame.phase||
      checked.countdownTicksLeft<frame.countdownTicksLeft;
    const refreshed=!streamLive||connectError;
    if(refreshed&&!advanced)return;
    matchId=value.matchId;seatId=value.seatId;phase='running';connectError=false;streamLive=true;
    if(advanced||refreshed){
      previous=advanced&&!refreshed&&frame&&now-lastAdvance<300?frame:null;
      frame=checked;receivedAt=lastAdvance=now;
      const own=frame.players.find(player=>player.id===seatId);
      seq=Math.max(seq,own.ack);
      if(holdLeave&&leaveUnknown&&frame.tick>holdLeaveTick){holdLeave=false;leaveUnknown=false;}
      if(!holdLeave&&notice&&frame.tick>Math.max(holdLeaveTick,lastInputBlockTick))notice='';
    }
    updateHud(now);kick();
  }

  function openSource(){
    if(source||accountId===null||typeof EventSource!=='function'||result!==null)return;
    const scope=accountId,current=new EventSource('/ranked/live');
    source=current;
    current.addEventListener('state',event=>accept(event,current,scope));
    current.addEventListener('error',()=>{
      if(current!==source)return;
      if(current.readyState===EventSource.CLOSED){current.close();source=null;}
      streamLive=false;connectError=true;stopSteering();cancelLeave();
      updateHud();
    });
  }

  function sync(view){
    const next=Number.isSafeInteger(view?.accountId)&&view.accountId>0?view.accountId:null;
    const oldState=lobbyView?.state;
    lobbyView=view;
    if(next!==accountId){
      accountId=next;rejectedView=null;clearMatch();section.hidden=true;
    }
    if(next===null)return;
    if(!openings.has(view.state))return; // preserve an already witnessed result
    if(rejectedView===view)return;
    const newStart=view.state==='running'&&oldState!=='running'&&oldState!=='settling'&&oldState!=='saving';
    if(result&&newStart)clearMatch();
    const first=section.hidden;
    section.hidden=false;
    const focusFromLobby=first&&visible()&&document.activeElement?.closest('#ranked-lobby');
    if(focusFromLobby){
      sectionTitle.focus({preventScroll:true});section.scrollIntoView({block:'nearest',behavior:'instant'});
    }
    if(!result)openSource();
    updateHud();
  }

  function canSteer(){
    return visible()&&g&&runState()&&fresh()&&!holdLeave&&!leaveModal.open&&!leaveFlight&&
      frame.tick>lastInputBlockTick&&frame.players.some(player=>player.id===seatId&&player.alive);
  }
  function aim(angle){
    if(!canSteer())return;
    if(lastSentAngle!==null&&Math.abs(angleDelta(lastSentAngle,angle))<.007){queueAngle=null;return;}
    queueAngle=angle;pumpInput();
  }
  async function pumpInput(){
    if(inputFlight||sendTimer||queueAngle===null)return;
    if(!canSteer()){queueAngle=null;return;}
    const now=performance.now(),delay=52-(now-lastSendAt);
    if(delay>0){sendTimer=setTimeout(()=>{sendTimer=0;void pumpInput();},Math.ceil(delay));return;}
    const angle=queueAngle;queueAngle=null;lastSentAngle=angle;lastSendAt=now;
    const local=matchId,self=accountId,epoch=inputEpoch,controller=new AbortController();
    const deadline=setTimeout(()=>controller.abort(),networkTimeout);
    inputFlight=controller;
    try{
      const response=await fetch('/ranked/input',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(self)},
        body:JSON.stringify({matchId:local,seq:++seq,angle})});
      if(!response.ok){
        const body=response.status===409?await response.json().catch(()=>null):null;
        if(local===matchId&&self===accountId&&epoch===inputEpoch){
          queueAngle=null;lastSentAngle=null;lastInputBlockTick=frame?.tick??-1;
          if(response.status===401||response.status===403||body?.error==='ranked_account_changed')refreshRequired();
        }
      }
    }catch{
      if(local===matchId&&self===accountId&&epoch===inputEpoch){
        queueAngle=null;lastSentAngle=null;lastInputBlockTick=frame?.tick??-1;
      }
    }finally{
      clearTimeout(deadline);
      if(inputFlight===controller){inputFlight=null;if(queueAngle!==null)void pumpInput();}
    }
  }
  function refreshRequired(){
    rejectedView=lobbyView;clearMatch();notice='Не удалось подтвердить аккаунт. Обнови статус рейтинга.';updateHud();
  }

  board.addEventListener('pointerdown',event=>{
    if(!canSteer()||event.button!==0||pointer!==null)return;
    event.preventDefault();board.focus({preventScroll:true});
    pointer=event.pointerId;keys.clear();
    try{board.setPointerCapture(pointer);}catch{}
    pointAim(event);
  });
  board.addEventListener('pointermove',event=>{
    if(!canSteer()||event.pointerId!==pointer&&event.pointerType!=='mouse')return;
    keys.clear();pointAim(event);
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture'])board.addEventListener(type,event=>{
    if(event.pointerId===pointer)pointer=null;
  });
  function pointAim(event){
    const rect=board.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0)return;
    const p=frame.players.find(player=>player.id===seatId);
    const x=clamp((event.clientX-rect.left)/rect.width,0,1)*1024;
    const y=clamp((event.clientY-rect.top)/rect.height,0,1)*704;
    if(!p||Math.hypot(x-p.x,y-p.y)<6)return;
    aim(Math.atan2(y-p.y,x-p.x));
  }
  function keyAim(){
    let x=0,y=0;
    for(const key of keys){const [dx,dy]=directions.get(key);x+=dx;y+=dy;}
    if(x||y)aim(Math.atan2(y,x));
  }
  board.addEventListener('keydown',event=>{
    if(!canSteer()||!directions.has(event.code)||event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return;
    event.preventDefault();
    if(event.repeat)return;
    keys.add(event.code);keyAim();
  });
  board.addEventListener('keyup',event=>{
    if(!keys.delete(event.code))return;
    if(canSteer()){event.preventDefault();keyAim();}
  });
  board.addEventListener('blur',stopSteering);
  window.addEventListener('blur',stopSteering);
  document.addEventListener('visibilitychange',()=>{
    stopSteering();cancelLeave();
    if(!document.hidden){resize=true;updateHud();kick();}
  });

  leave.addEventListener('click',()=>{
    if(!visible()||phase!=='running'||!frame||!fresh()||holdLeave||leaveModal.open||typeof leaveModal.showModal!=='function')return;
    stopSteering();leaveAsk={matchId,accountId};
    leaveModal.showModal();
  });
  leaveModal.addEventListener('cancel',event=>{event.preventDefault();cancelLeave(true);});
  el('ranked-arena-leave-cancel').addEventListener('click',()=>cancelLeave(true));
  el('ranked-arena-leave-accept').addEventListener('click',async ()=>{
    const ask=leaveAsk;
    if(!ask||ask.matchId!==matchId||ask.accountId!==accountId||!leaveModal.open||!fresh()||leaveFlight||phase!=='running'){
      cancelLeave();return;
    }
    cancelLeave(true);stopSteering();holdLeave=true;leaveUnknown=false;holdLeaveTick=frame.tick;notice='Выход подтверждается сервером…';
    const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),4000);
    leaveFlight=controller;updateHud();
    try{
      const response=await fetch('/ranked/leave',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(ask.accountId)},
        body:JSON.stringify({matchId:ask.matchId})});
      const responseBody=response.status===409?await response.json().catch(()=>null):null;
      if(leaveFlight!==controller||phase!=='running')return;
      if(response.status===401||response.status===403||responseBody?.error==='ranked_account_changed'){
        refreshRequired();return;
      }
      if(!response.ok)throw Error('leave_unconfirmed');
      notice='Выход отправлен. Жду подтверждённый итог…';
    }catch{
      if(leaveFlight===controller&&phase==='running'){
        notice='Выход не подтверждён. Жду новые данные сервера…';
        leaveUnknown=true;holdLeaveTick=frame?.tick??holdLeaveTick;
      }
    }finally{
      clearTimeout(deadline);
      if(leaveFlight===controller){leaveFlight=null;updateHud();}
    }
  });
  reconnect.addEventListener('click',()=>{
    if(!visible()||!connectError||rejectedView===lobbyView)return;
    stopSource();stopSteering();openSource();updateHud();
  });

  function kick(){
    if(!raf&&visible()&&frame&&g)raf=requestAnimationFrame(paint);
  }
  function paint(now){
    raf=0;
    if(!visible()||!frame||!g||!grid2d||!pellet2d)return;
    const wasFresh=fresh(now);
    if(!wasFresh&&phase==='running'&&(keys.size||queueAngle!==null||pointer!==null||leaveModal.open)){
      stopSteering();cancelLeave();
    }
    const ratio=clamp(window.devicePixelRatio||1,1,2);
    if(resize){
      const w=Math.min(1600,Math.max(1,Math.round(board.clientWidth*ratio)));
      const h=Math.round(w*704/1024);
      if(board.width!==w||board.height!==Math.max(1,h)){board.width=w;board.height=Math.max(1,h);}
      resize=false;paintedFrame=null;
    }
    const mix=previous&&!reduced.matches?clamp((now-receivedAt)/stepMs,0,1):1;
    if(frame!==paintedFrame||mix<1){
      paintBoard(mix);
      if(mix===1)paintedFrame=frame;
    }
    updateHud(now);
    if(phase==='running'&&wasFresh||mix<1)kick();
  }

  function paintBoard(mix){
    const food=frame.food;
    if(!previousFood||food.length!==previousFood.length||
      food.some((point,i)=>point[0]!==previousFood[i][0]||point[1]!==previousFood[i][1])){
      drawFood(pellet2d,food,1024,704);previousFood=food;
    }
    g.setTransform(board.width/1024,0,0,board.height/704,0,0);
    g.drawImage(grid,0,0);g.drawImage(pellets,0,0);
    g.lineJoin='round';g.lineCap='round';
    const ordered=frame.players.slice().sort((a,b)=>Number(a.id===seatId)-Number(b.id===seatId));
    for(const p of ordered){
      if(!p.alive)continue;
      const raw=mix<1?previous.players.find(other=>other.id===p.id&&other.alive):null;
      const from=raw&&p.bodySerial>=raw.bodySerial&&p.bodySerial-raw.bodySerial<9?raw:null;
      const x=from?from.x+(p.x-from.x)*mix:p.x,y=from?from.y+(p.y-from.y)*mix:p.y;
      const heading=from?from.heading+angleDelta(from.heading,p.heading)*mix:p.heading;
      const shift=from?p.bodySerial-from.bodySerial:0;
      g.beginPath();g.moveTo(x,y);
      for(let i=0;i<p.body.length;i++){
        const [tx,ty]=p.body[i],prior=from?.body[i-shift];
        if(from){
          const px=prior?.[0]??from.x,py=prior?.[1]??from.y;
          g.lineTo(px+(tx-px)*mix,py+(ty-py)*mix);
        }else g.lineTo(tx,ty);
      }
      g.strokeStyle='#25334c';g.lineWidth=20;g.stroke();
      g.strokeStyle=p.color;g.lineWidth=14;g.stroke();
      drawHead(g,{x,y,heading,color:p.color,own:p.id===seatId,shield:false,boost:false,arena:'night'},reduced.matches);
    }
  }
  if(typeof ResizeObserver==='function')new ResizeObserver(()=>{resize=true;kick();}).observe(board);
  window.addEventListener('resize',()=>{resize=true;kick();});
  return Object.freeze({sync});
}
