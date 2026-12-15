export const TRAINING_REPORT_MOTION_BUILD='10a394bf826d64ec';
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
export const TURN_SPEED=9.6;
export const BASE_SPEED=132, BOOST_MULTIPLIER=1.55;
export function steer(heading,spin,desired,dt,arena){
  const delta=Math.atan2(Math.sin(desired-heading),Math.cos(desired-heading));
  if(arena!=='ice')return {heading:heading+clamp(delta,-TURN_SPEED*dt,TURN_SPEED*dt),spin:0};
  const aim=clamp(delta*7,-5.7,5.7),ease=-Math.expm1(-dt/.13);
  return {heading:heading+aim*dt+(spin-aim)*.13*ease,spin:spin+(aim-spin)*ease};
}
export function advanceLocal(p,desired,boost,seconds,world,arena){
  const dt=clamp(seconds,0,.12);
  const old=Number.isFinite(p.heading)?p.heading:0;
  const {heading,spin}=steer(old,Number.isFinite(p.spin)?p.spin:0,desired,dt,arena);
  const distance=BASE_SPEED*(boost?BOOST_MULTIPLIER:1)*dt;
  return {x:clamp(p.x+Math.cos(heading)*distance,8,world.width-8),y:clamp(p.y+Math.sin(heading)*distance,8,world.height-8),heading,spin};
}
export function predictPose(p,desired,boost,seconds,world,arena){
  let base=p;let remain=clamp(seconds,0,.12);
  while(remain>1e-6){const dt=Math.min(.01,remain);base=advanceLocal(base,desired,boost,dt,world,arena);remain-=dt;}
  return base;
}
export function makeControlQueue({send, minMs=52, maxInFlight=3, now=()=>performance.now(), later=setTimeout, cancel=clearTimeout}){
  let pending=null,timer=null,last=-Infinity,inFlight=0,stopped=false,serial=0;
  const loop=()=>{
    if(stopped||!pending||timer!==null||inFlight>=maxInFlight)return;
    const wait=minMs-(now()-last);
    if(wait>0){timer=later(()=>{timer=null;loop()},Math.ceil(wait));return;}
    const current=pending;pending=null;last=now();inFlight++;
    Promise.resolve().then(()=>{if(!stopped)return send(current.value)}).then(ok=>{
      if(ok===false&&!stopped&&current.serial===serial&&current.tries===0){pending={...current,tries:1};}
    }).catch(()=>{}).finally(()=>{inFlight--;loop()});
  };
  return {
    offer(value){if(stopped)return;pending={value,serial:++serial,tries:0};loop();},
    stop(){stopped=true;pending=null;if(timer!==null){cancel(timer);timer=null;}}
  };
}

export function interpolatePlayer(before,after,mix){
  if(!before?.alive||!after.alive||mix>=1||Math.hypot(after.x-before.x,after.y-before.y)>72)return after;
  const a=clamp(mix,0,1);
  const x=before.x+(after.x-before.x)*a,y=before.y+(after.y-before.y)*a;
  return {x,y};
}

export function interpolationPair(frames,at){
  if(frames.length===0)return null;
  let previous=frames[0];
  for(let i=1;i<frames.length;i++){
    const current=frames[i];
    if(at<=current.at){
      const span=current.at-previous.at;
      if(span<=0||span>180)return {before:current,after:current,mix:1};
      return {before:previous,after:current,mix:clamp((at-previous.at)/span,0,1)};
    }
    previous=current;
  }
  return {before:previous,after:previous,mix:1};
}
export function frameRate(frameCount,elapsedMs){
  return frameCount>0&&elapsedMs>0?Math.round(frameCount*1000/elapsedMs):0;
}

// Count completed animation intervals only. null means a discontinuity
// invalidated the displayed rate; undefined means the sample is warming up.
export function makeFrameMeter(){
  let start=null,last=null,frames=0;
  const reset=()=>{start=null;last=null;frames=0;};
  return {reset,sample(now){
    if(!Number.isFinite(now)){reset();return null;}
    if(last===null||now<last||now-last>500){
      start=last=now;frames=0;return null;
    }
    if(now===last)return;
    last=now;frames++;
    const elapsed=now-start;
    if(elapsed<1000)return;
    const rate=frameRate(frames,elapsed);
    start=now;frames=0;
    return rate;
  }};
}

// A bounded opt-in window of foreground render timestamps, not display Hz.
export function makeFrameTimingMeter(){
 let start=null,last=null;
 const durations=[];
 const reset=()=>{start=null;last=null;durations.length=0;};
 return {reset,sample(now){
  if(!Number.isFinite(now)){reset();return null;}
  if(last===null||now<last||now-last>500||durations.length>=4096){
   // A foreground gap is useful evidence but not a representative part
   // of the stable 3s window. Explicit visibility/geometry reset clears
   // last first, so background or rotation time does not appear here.
   const gapMs=last===null?0:now-last;
   reset();start=last=now;
   return gapMs>500?{pauseMs:Math.ceil(gapMs)}:null;
  }
  if(now===last)return;
  durations.push(now-last);last=now;
  if(now-start<3000)return;
  durations.sort((a,b)=>a-b);
  const percentile=value=>Math.ceil(durations[Math.ceil(value*durations.length)-1]);
  // Raw browser intervals, not a screen-Hz measurement. Count only once
  // per completed report window rather than adding work on every frame.
  let over50=0,between7And10=0,between15And19=0;
  for(const ms of durations){
   if(ms>50)over50++;
   else if(ms>=7&&ms<=10)between7And10++;
   else if(ms>=15&&ms<=19)between15And19++;
  }
  const result={p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:Math.ceil(durations[durations.length-1]),
   over50,intervals:durations.length,fps:Math.round(durations.length*1000/(now-start)),between7And10,between15And19};
  durations.length=0;start=now;
  return result;
 }};
}

// Last 128 observed client send-to-authoritative-ACK intervals. Not ping,
// display input latency, missing commands or a statistical population.
export function makeTrainingAckMeter(){
 const samples=new Float64Array(128);
 let count=0,next=0;
 return {
  reset(){count=next=0;},
  observe(ms){
   if(!Number.isFinite(ms)||ms<0||ms>=5000)return;
   samples[next]=ms;next=(next+1)%samples.length;count=Math.min(count+1,samples.length);
  },
  summary(){
   if(!count)return null;
   const sorted=samples.slice(0,count).sort(),q=fraction=>Math.ceil(sorted[Math.ceil(fraction*count)-1]);
   return {count,p50:q(.5),p95:q(.95),max:Math.ceil(sorted[sorted.length-1])};
  }
 };
}

const practiceScore=v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000;

// Narrow local award: only a complete ordinary bot-training result for
// the current real player and arena. Zero never creates a record.
export function trainingScoreForFinal(round,session,arena){
 if(session?.training!==true||typeof session.id!=='string'||!session.id||session.mode!=='timed'||session.quick===true||session.wideTraining===true||
  !['night','ice'].includes(arena)||session.arena!==arena||round?.training!==true||round.phase!=='finished'||
  !Number.isSafeInteger(round.number)||round.number<1||!['time','eliminated'].includes(round.cause)||
  !Array.isArray(round.ranking))return null;
 const queued=round.lobby?.queued;
 if(queued!==undefined&&(!Array.isArray(queued)||queued.includes(session.id)))return null;
 const matches=round.ranking.filter(row=>row?.id===session.id);
 const own=matches[0];
 return matches.length===1&&own?.bot!==true&&!own?.disconnectReason&&practiceScore(own?.score)?own.score:null;
}

export function mergeTrainingBest(held,stored){
 const best={};
 for(const arena of ['night','ice']){
  const old=held?.[arena],saved=stored?.[arena];
  const value=Math.max(practiceScore(old)?old:0,practiceScore(saved)?saved:0);
  if(value>0)best[arena]=value;
 }
 return best;
}

export function trailOrigin(before,after,index){
  const shift=Math.max(0,after.bodySerial-before.bodySerial);
  return before.body[index-shift]||[before.x,before.y];
}

export function cameraView(world,viewport,target,previous=null,dt=0,zoom=null){
  if(Number.isFinite(zoom)&&viewport?.width>0&&viewport.height>0){
    const aspect=viewport.width/viewport.height,portrait=Boolean(viewport.portrait);
    const fit=Math.min(world.width,world.height*aspect);
    const widthAtOne=portrait?Math.min(465,fit*.8):fit*.8;
    const targetWidth=Math.min(fit,widthAtOne/clamp(zoom,.8,1));
    const k=1-Math.exp(-clamp(dt,0,60)/110);
    const stable=previous?.adaptive===true&&previous.portrait===portrait&&Math.abs(previous.width/previous.height-aspect)<.01;
    const width=stable?Math.min(fit,previous.width+(targetWidth-previous.width)*k):targetWidth;
    const height=width/aspect,maxX=Math.max(0,world.width-width),maxY=Math.max(0,world.height-height);
    const x=clamp((target?.x??world.width/2)-width/2,0,maxX),y=clamp((target?.y??world.height/2)-height/2,0,maxY);
    const follow=stable&&Math.hypot(previous.x-x,previous.y-y)<100;
    return {x:follow?clamp(previous.x+(x-previous.x)*k,0,maxX):x,
      y:follow?clamp(previous.y+(y-previous.y)*k,0,maxY):y,width,height,portrait,adaptive:true};
  }
  if((!viewport?.portrait&&!viewport?.wide)||viewport.width<=0||viewport.height<=0)
    return {x:0,y:0,width:world.width,height:world.height,portrait:false};
  const aspect=viewport.width/viewport.height;
  const portrait=Boolean(viewport.portrait);
  const width=Math.min(portrait?465:1056,world.width,world.height*aspect);
  const height=portrait?width/aspect:Math.min(world.height,width/aspect);
  const maxX=world.width-width,maxY=world.height-height;
  const x=clamp((target?.x??world.width/2)-width/2,0,maxX);
  const y=clamp((target?.y??world.height/2)-height/2,0,maxY);
  if(!previous||(!portrait&&previous.portrait)||Math.abs(previous.width-width)>.1||Math.abs(previous.height-height)>.1||Math.hypot(previous.x-x,previous.y-y)>100){
    return {x,y,width,height,portrait};
  }
  const k=1-Math.exp(-clamp(dt,0,60)/70);
  const smoothX=previous.x+(x-previous.x)*k,smoothY=previous.y+(y-previous.y)*k;
  // Retain the established portrait camera; wide desktop also bounds small resizes.
  return {x:portrait?smoothX:clamp(smoothX,0,maxX),y:portrait?smoothY:clamp(smoothY,0,maxY),width,height,portrait};
}
export function cameraPoint(view,rect,clientX,clientY){
  return {
    x:view.x+(clientX-rect.left)*view.width/rect.width,
    y:view.y+(clientY-rect.top)*view.height/rect.height
  };
}

// Stick to the current living target. When it disappears, prefer a human,
// then the strongest living score with a stable tie break. This is only
// a view selection; it has no effect on authoritative ranking.
const spectatorCandidate=p=>p?.alive===true&&typeof p.id==='string'&&Number.isFinite(p.x)&&Number.isFinite(p.y);
export function pickSpectator(players,previousId){
 if(!Array.isArray(players))return null;
 let best=null;
 for(const p of players){
  if(!spectatorCandidate(p))continue;
  if(p.id===previousId)return p;
  const score=Number.isSafeInteger(p.score)?p.score:0;
  const bestScore=Number.isSafeInteger(best?.score)?best.score:0;
  if(!best||Boolean(best.bot)!==Boolean(p.bot)&&!p.bot||
      Boolean(best.bot)===Boolean(p.bot)&&(score>bestScore||score===bestScore&&p.id<best.id))best=p;
 }
 return best;
}


// Keep the switch order stable even if scores or snapshot order change.
export function nextSpectator(players,currentId){return cycleSpectator(players,currentId,false);}
export function previousSpectator(players,currentId){return cycleSpectator(players,currentId,true);}
function cycleSpectator(players,currentId,reverse){
 const before=(a,b)=>reverse?a>b:a<b;
 if(!Array.isArray(players)||typeof currentId!=='string')return null;
 let first=null,next=null;
 for(const p of players){
  if(!spectatorCandidate(p)||p.id===currentId)continue;
  if(!first||before(p.id,first.id))first=p;
  if(before(currentId,p.id)&&(!next||before(p.id,next.id)))next=p;
 }
 return next??first;
}


const trainingBearings=['справа','справа внизу','внизу','слева внизу','слева','слева вверху','вверху','справа вверху'];
// Only disclosed, still-available objectives are candidates. No steering
// cue is sent to the server and no completed requirement is suggested.
export function nearestTrainingTarget(player,world,mask,bonuses,portals){
 const {width:w,height:h}=world??{};
 if(player?.alive!==true||![w,h,player.x,player.y].every(Number.isFinite)||w<=0||h<=0||
    !Number.isInteger(mask)||mask<0||mask>7||mask===7)return null;
 let best=null,dist=Infinity;
 const consider=(item,label,order)=>{
  const {x,y}=item??{};
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>w||y>h)return;
  const dx=x-player.x,dy=y-player.y,d=dx*dx+dy*dy;
  if(d>dist||d===dist&&best&&order>=best.order)return;
  const direction=d<32**2?'рядом':trainingBearings[(Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%8];
  best={x,y,label,direction,order,kind:order<2?item.kind:'portal'};dist=d;
 };
 if(Array.isArray(bonuses))for(const item of bonuses){
  if(!(mask&1)&&item?.kind==='magnet')consider(item,'Магнит',0);
  if(!(mask&2)&&item?.kind==='shield')consider(item,'Щит',1);
 }
 if(!(mask&4)&&Array.isArray(portals))for(const item of portals){
  if(item?.id==='a')consider(item,'Портал А',2);
  if(item?.id==='b')consider(item,'Портал Б',3);
 }
 return best;
}

// These are presentation helpers; the server remains the source of mass,
// collisions and elapsed bonus time. Stock packets keep the old behavior.
export function gameplayBoost(frame,player,pressed){
  return frame?.rules==='v2' ? Number(player?.speedMs)>0||(pressed&&Number(player?.score)>=1) : Boolean(pressed);
}
const v2Powers=[['magnet','magnetMs','Магнит','∪'],['speed','speedMs','Скорость','⚡'],['double','doubleMs','Еда ×2','×2']];
export function gameplayPowerStates(frame,player){
  if(frame?.rules!=='v2'||player?.alive!==true||frame.round&&frame.round.phase!=='active')return [];
  const active=[];
  for(const [kind,key,label,icon] of v2Powers){
    const ms=player[key];
    if(Number.isSafeInteger(ms)&&ms>0)active.push({kind,label,icon,seconds:Math.ceil(ms/1000)});
  }
  return active;
}
export function gameplayPowers(frame,player){
  return gameplayPowerStates(frame,player).map(({label,seconds})=>label+' '+seconds+' с');
}
export function gameplayFeed(frame){
  if(frame?.rules!=='v2'||!Array.isArray(frame.feed)||!Number.isSafeInteger(frame.tick)||
     frame.round&&frame.round.phase!=='active')return [];
  const items=new Map();
  for(const entry of frame.feed){
    if(!entry||!Number.isSafeInteger(entry.tick)||entry.tick>frame.tick||frame.tick-entry.tick>=100||
       typeof entry.victim!=='string')continue;
    const {victim,killer,cause}=entry;
    const text=cause==='snake'&&typeof killer==='string'?killer+' → '+victim:
      cause==='wall'?victim+' · удар о стену':cause==='head'?'Лоб в лоб: '+victim:'';
    if(text)items.set(entry.tick+':'+(entry.victimId??victim),{text,key:entry.tick+':'+(entry.victimId??victim)});
  }
  return [...items.values()].slice(-4);
}
export function gameplayZoom(bodyLength){return 1-.2*clamp((bodyLength-12)/144,0,1);}

// One hint for the closest off-screen pickup, in world coordinates. No
// predictions or other information beyond the server's visible minimap.
export function offscreenBonusHint(bonuses,view,world,head){
 if(!Array.isArray(bonuses)||!view||!world||!head||
    ![view.x,view.y,view.width,view.height,world.width,world.height,head.x,head.y].every(Number.isFinite)||
    view.width<=0||view.height<=0||world.width<=0||world.height<=0)return null;
 const eligible=new Set(['magnet','speed','double']);
 const pad=17,right=view.x+view.width,bottom=view.y+view.height;
 let result=null,nearest=Infinity;
 for(let i=0;i<Math.min(8,bonuses.length);i++){
  const {kind,x,y}=bonuses[i]??{};
  if(!eligible.has(kind)||!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>world.width||y>world.height||
     (x>=view.x-pad&&x<=right+pad&&y>=view.y-pad&&y<=bottom+pad))continue;
  const dx=x-head.x,dy=y-head.y,d=dx*dx+dy*dy;
  if(d<=0||d>=nearest)continue;
  nearest=d;
  result={kind,sector:(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8};
 }
 return result;
}
