import {makePeerTimeline} from './peer-timeline.js';
import {skinFor} from './skins.js';
import * as recovery from './recovery.js';
import * as visuals from './visual.js';
import * as motion from './motion.js';
const TRAINING_REPORT_UI_BUILD='a7781d4df4e03abd';
const {makeControlQueue,predictPose,interpolationPair,interpolatePlayer,advanceLocal,cameraView,cameraPoint}=motion;
const {retryWait,streamEndReason,watchSnapshots}=recovery;
const requestTimeoutSignal=recovery.requestTimeoutSignal??(ms=>AbortSignal.timeout(ms));
const {collectImpacts,drawArena,drawFood,drawHead,drawImpacts}=visuals;
// A cached older renderer can still play; pickup halos are optional.
const collectFoodBursts=visuals.collectFoodBursts??(()=>[]);
const drawFoodBursts=visuals.drawFoodBursts??(()=>{});
const drawMagnetPickup=visuals.drawMagnetPickup??(()=>{});
const drawMagnetAura=visuals.drawMagnetAura??(()=>{});
const drawGameplayPickup=visuals.drawGameplayPickup??(()=>{});
const drawEndlessMapPickups=visuals.drawEndlessMapPickups??null;
const gameplayBoost=motion.gameplayBoost??((_frame,_player,pressed)=>Boolean(pressed));
const drawBodyShieldPickup=visuals.drawBodyShieldPickup??(()=>{});
const drawBodyShieldAura=visuals.drawBodyShieldAura??(()=>{});
const drawBodyShieldBreak=visuals.drawBodyShieldBreak??(()=>{});
const drawPortalGate=visuals.drawPortalGate??(()=>{});
const drawPortalArrival=visuals.drawPortalArrival??(()=>{});
const portalColor=visuals.portalColor??(()=>null);
const drawTrainingMapPortals=typeof visuals.drawTrainingMapPortals==='function'?visuals.drawTrainingMapPortals:null;
const trainingEdge=typeof visuals.trainingEdge==='function'?visuals.trainingEdge:null;
const drawTrainingMapPickups=typeof visuals.drawTrainingMapPickups==='function'?visuals.drawTrainingMapPickups:null;
const drawTrainingTargetOutline=typeof visuals.drawTrainingTargetOutline==='function'?visuals.drawTrainingTargetOutline:null;
// An older cached visual module still draws every body normally.
const trailVisible=visuals.makeTrailVisibility?.()??(()=>true);
const $=id=>document.getElementById(id);
const canvas=$('board'),ctx=canvas.getContext('2d');
const form=$('join'), params=new URLSearchParams(location.search);
const gameplayLobby=$('room-mode')?.dataset?.gameplayV2==='1';
if(gameplayLobby){
 const sandbox=$('room-mode')?.querySelector('option[value="sandbox"]');
 const filter=$('room-filter-mode')?.querySelector('option[value="sandbox"]');
 const note=$('room-mode-details')?.querySelector('.mode-sandbox');
 if(sandbox)sandbox.textContent='Бесконечная арена · боты и бонусы';
 if(filter)filter.textContent='Бесконечная арена';
 if(note)note.textContent='Боты, бонусы и подсказка о стене. Без таймера, рейтинга и наград.';
}
function gameplayKills(player){return Number.isSafeInteger(player?.kills)&&player.kills>=0?' ⚔ '+player.kills:'';}
let lastGameplayAnnouncement=-Infinity,gameplayFeedKey='',gameplayLastAnnounced='';
function hideGameplayFeed(){
 const list=$('gameplay-feed'),announcement=$('gameplay-announcement');
 if(list&&!list.hidden)list.hidden=true;
 if(announcement?.textContent)announcement.textContent='';
}
function paintGameplayFeed(frame,now){
 const list=$('gameplay-feed'),announcement=$('gameplay-announcement');
 if(!list||!announcement)return;
 // Cached or buffered frames while offline are not fresh gameplay cues.
 if(frame?.rules==='v2'&&(!online||!gameInputPageActive())){hideGameplayFeed();return;}
 const rows=motion.gameplayFeed?.(frame)??[];
 const key=JSON.stringify(rows);
 if(list.hidden!==!rows.length)list.hidden=!rows.length;
 if(key!==gameplayFeedKey){
  gameplayFeedKey=key;
  list.replaceChildren(...rows.map(row=>{
   const el=document.createElement('li');el.textContent=row.text;return el;
  }));
 }
 if(!frame||frame.rules!=='v2'){
  gameplayLastAnnounced='';lastGameplayAnnouncement=-Infinity;announcement.textContent='';return;
 }
 const current=rows[rows.length-1];
 if(current&&current.key!==gameplayLastAnnounced&&!document.hidden&&now-lastGameplayAnnouncement>=1000){
  gameplayLastAnnounced=current.key;lastGameplayAnnouncement=now;announcement.textContent=current.text;
 }
}
// Available only in the explicitly enabled local experiment document.
const wideEntry=document.getElementById('wide-training'),wideChallengeEntry=document.getElementById('wide-challenge');
const wideHeader={'X-Snake-Wide-Training':'1'};
const wideMapHelp=$('wide-minimap-help');
const endlessMapHelp=$('endless-minimap-help');

// Optional presentation for powers in the reward-free large training arena.
function wideTraining(seat){return seat?.wideTraining===true&&seat?.training===true;}
function trainingPickup(frame,kind){
 const p=Array.isArray(frame?.bonuses)?frame.bonuses.find(p=>p?.kind===kind):null;
 return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=worldW&&p.y>=0&&p.y<=worldH?p:null;
}
function magnetLeft(p){
 return p?.alive===true&&Number.isSafeInteger(p.magnetMs)&&p.magnetMs>0?p.magnetMs:0;
}
function bodyShieldBreakLeft(p){
 return p?.alive===true&&Number.isSafeInteger(p.bodyShieldBrokenMs)&&p.bodyShieldBrokenMs>0?p.bodyShieldBrokenMs:0;
}
let powersHud=null,magnetHud=null,magnetLabel=null,magnetClock=null,bodyShieldHud=null,gameplayPowersHud=null;
function createPowerHud(id,role){
 if(!powersHud){
  powersHud=document.createElement('div');powersHud.className='training-power-huds';canvas.after(powersHud);
 }
 const hud=document.createElement('div');hud.id=id;hud.hidden=true;
 if(role)hud.setAttribute('role',role);
 powersHud.append(hud);
 return hud;
}
function paintMagnet(frame,player){
 const seconds=Math.ceil(magnetLeft(player)/1000);
 const stage=seconds?'active':trainingPickup(frame,'magnet')?'pickup':'';
 if(!stage){
  if(magnetHud&&!magnetHud.hidden)magnetHud.hidden=true;
  return;
 }
 if(!magnetHud){
  magnetHud=createPowerHud('magnet-hud');
  magnetLabel=document.createElement('span');magnetLabel.setAttribute('role','status');
  magnetClock=document.createElement('span');magnetClock.id='magnet-time';
  magnetClock.setAttribute('role','timer');magnetClock.setAttribute('aria-live','off');
  magnetHud.append(magnetLabel,magnetClock);
 }
 if(magnetHud.dataset.state!==stage){
  magnetHud.dataset.state=stage;
  magnetLabel.textContent=seconds?'Магнит действует':'Магнит на поле';
  magnetClock.hidden=!seconds;
 }
 const text=seconds?seconds+' с':'';
 if(magnetClock.textContent!==text)magnetClock.textContent=text;
 if(magnetHud.hidden)magnetHud.hidden=false;
}
const bodyShieldLabels={pickup:'Щит на поле',charged:'Щит держит один удар',broken:'Щит разбит'};
function paintBodyShield(frame,player){
 const stage=player?.bodyShield===true?'charged':bodyShieldBreakLeft(player)?'broken':trainingPickup(frame,'shield')?'pickup':'';
 if(!stage){
  if(bodyShieldHud&&!bodyShieldHud.hidden)bodyShieldHud.hidden=true;
  return;
 }
 if(!bodyShieldHud)bodyShieldHud=createPowerHud('body-shield-hud','status');
 if(bodyShieldHud.dataset.state!==stage){
  bodyShieldHud.dataset.state=stage;bodyShieldHud.textContent=bodyShieldLabels[stage];
 }
 if(bodyShieldHud.hidden)bodyShieldHud.hidden=false;
}
let spawnShieldHud=null;
function paintSpawnProtection(frame,own){
 const playing=frame?.round?.phase==='active'||Boolean(frame&&frame.round==null&&session?.mode==='sandbox');
 const active=online&&gameInputPageActive()&&playing&&own?.alive===true&&own.shield===true;
 if(!active&&!spawnShieldHud)return;
 if(!spawnShieldHud){
  spawnShieldHud=createPowerHud('spawn-shield-hud','status');
  spawnShieldHud.textContent='Стартовый щит: от змей, не от стен';
 }
 if(spawnShieldHud.hidden===active)spawnShieldHud.hidden=!active;
}
let edgeHud=null,warningEdge=null;
const edgeLabels={left:'слева',right:'справа',top:'сверху',bottom:'снизу'};
function paintTrainingEdge(own){
 const edge=own?(trainingEdge?.(own,worldW,worldH,warningEdge)??null):null;
 if(edge===warningEdge)return;
 warningEdge=edge;
 if(!edge){
  if(edgeHud)edgeHud.hidden=true;
  return;
 }
 if(!edgeHud){
  edgeHud=createPowerHud('training-edge-warning','status');
  powersHud.prepend(edgeHud);
 }
 edgeHud.dataset.edge=edge;
 edgeHud.textContent='Граница рядом: '+edgeLabels[edge];
 edgeHud.hidden=false;
}
function canShowEndlessMap(frame,player,connected){
 return Boolean(drawEndlessMapPickups&&connected&&frame?.rules==='v2'&&frame.round==null&&
  session?.mode==='sandbox'&&!session.training&&!session.quick&&player?.alive===true);
}
const bonusCompassDirections=[
 ['→','справа'],['↘','справа внизу'],['↓','снизу'],['↙','слева внизу'],
 ['←','слева'],['↖','слева вверху'],['↑','сверху'],['↗','справа вверху']
];
const bonusCompassNames={magnet:'Магнит',speed:'Скорость',double:'Еда ×2'};
let bonusCompass=null,bonusCompassKey='';
function paintBonusCompass(hint){
 const dir=hint&&bonusCompassDirections[hint.sector],name=hint&&bonusCompassNames[hint.kind];
 const key=dir&&name?hint.kind+':'+hint.sector:'';
 if(key===bonusCompassKey)return;
 bonusCompassKey=key;
 if(!key){if(bonusCompass)bonusCompass.hidden=true;return;}
 if(!bonusCompass){
  bonusCompass=createPowerHud('bonus-compass','group');
  const label=document.createElement('span'),arrow=document.createElement('span');
  arrow.setAttribute('aria-hidden','true');arrow.className='bonus-compass-arrow';
  bonusCompass.append(label,arrow);
 }
 bonusCompass.dataset.kind=hint.kind;
 bonusCompass.setAttribute('aria-label',name+' за экраном '+dir[1]);
 bonusCompass.firstElementChild.textContent=name+' за экраном';
 bonusCompass.lastElementChild.textContent=dir[0];
 bonusCompass.hidden=false;
}
function paintTrainingPowers(frame,player){
 paintSpawnProtection(frame,player);
 const live=online&&gameInputPageActive()&&player?.alive===true;
 const training=live&&session?.training===true&&frame?.round?.phase==='active';
 const freeArena=live&&session?.mode==='sandbox'&&!session.training&&!session.quick&&frame&&frame.round==null;
 const wide=training&&wideTraining(session);
 const hideMapHelp=!wide||!drawTrainingMapPickups||preferences.minimap==='off';
 if(wideMapHelp&&wideMapHelp.hidden!==hideMapHelp)wideMapHelp.hidden=hideMapHelp;
 if(endlessMapHelp){
  const show=preferences.minimap!=='off'&&canShowEndlessMap(frame,player,online&&gameInputPageActive());
  if(endlessMapHelp.hidden===show)endlessMapHelp.hidden=!show;
  if(!show&&typeof paintBonusCompass==='function')paintBonusCompass(null);
 }
 paintTrainingEdge(training||freeArena?player:null);
 paintMagnet(wide?frame:null,wide?player:null);
 paintBodyShield(wide?frame:null,wide?player:null);

}

const gameplayPowerBadges=new Map();
function paintGameplayPowers(frame,player){
 const playing=online&&gameInputPageActive()&&(!frame?.round||frame.round.phase==='active');
 const badges=Boolean(motion.gameplayPowerStates);
 const active=playing?(motion.gameplayPowerStates?.(frame,player)??motion.gameplayPowers?.(frame,player)??[]):[];
 if(!active.length&&!gameplayPowersHud)return;
 if(!gameplayPowersHud){
  gameplayPowersHud=document.createElement('div');
  gameplayPowersHud.id='gameplay-powers';gameplayPowersHud.className='gameplay-power-deck';
  gameplayPowersHud.setAttribute('role','timer');gameplayPowersHud.setAttribute('aria-live','off');
  gameplayPowersHud.setAttribute('aria-label','Активные бонусы');
  canvas.after(gameplayPowersHud);
 }
 const hud=gameplayPowersHud;
 if(hud.hidden!==!active.length)hud.hidden=!active.length;
 if(!badges){
  const text=active.join(' · ');
  if(hud.textContent!==text)hud.textContent=text;
  return;
 }
 for(const item of active){
  let badge=gameplayPowerBadges.get(item.kind);
  if(!badge){
   const el=document.createElement('span'),icon=document.createElement('span'),text=document.createElement('span');
   el.className='gameplay-power-badge';el.dataset.power=item.kind;
   icon.className='gameplay-power-icon';icon.setAttribute('aria-hidden','true');
   const bolt=item.kind==='speed'?visuals.makeSpeedBoltIcon?.(document):null;
   if(bolt)icon.append(bolt);else icon.textContent=item.icon;
   el.append(icon,text);hud.append(el);badge={el,text};gameplayPowerBadges.set(item.kind,badge);
  }
  const value=item.label+' '+item.seconds+' с';
  if(badge.text.textContent!==value)badge.text.textContent=value;
  if(badge.el.hidden)badge.el.hidden=false;
 }
 for(const [kind,{el}] of gameplayPowerBadges){
  if(!el.hidden&&!active.some(p=>p.kind===kind))el.hidden=true;
 }
}

// Portal movement is an authoritative discontinuity, not a local animation.
let portalRound=null,portalSerial=0,portalSnapPending=false,portalArrival=null,portalHud=null;
const portalNoticeMs=1100;
function observedPortalHop(player){
 const hop=player?.portalHop;
 if((hop?.from==='a'&&hop.to==='b')||(hop?.from==='b'&&hop.to==='a'))
  return {from:hop.from,to:hop.to};
 return null;
}
const wideChallengeHud=$('wide-challenge-hud'),wideChallengeRecap=$('wide-challenge-recap');
const wideChallengeStrip=$('wide-challenge-strip'),wideChallengeGuide=$('wide-challenge-guide');
const wideChallengeLabels=['Магнит','Щит','Портал'];
let wideChallengeEnabled=false,wideChallengeProgress=null,wideChallengeTarget=null;
function observeWideChallenge(progress,round,player){
 if(round?.phase!=='active'||!Number.isSafeInteger(round.number)||round.number<1||
    (progress&&round.number<progress.round))return progress;
 const same=progress?.round===round.number;
 const before=same?progress.mask:0;
 let mask=before;
 if(player?.alive===true){
  if(magnetLeft(player))mask|=1;
  if(player.bodyShield===true||bodyShieldBreakLeft(player))mask|=2;
  if(Number.isSafeInteger(player.portalSerial)&&player.portalSerial>0&&observedPortalHop(player))mask|=4;
 }
 return same&&mask===before?progress:{round:round.number,mask};
}
function writeWideChallenge(node,text){
 if(!node)return;
 if(node.textContent!==text)node.textContent=text;
 if(node.hidden===Boolean(text))node.hidden=!text;
}
function paintWideChallenge(frame,player){
 if(!wideChallengeHud&&!wideChallengeRecap)return;
 const round=frame?.round,shown=wideChallengeEnabled&&wideTraining(session)&&online&&!document.hidden;
 if(shown&&player?.id===session.id)wideChallengeProgress=observeWideChallenge(wideChallengeProgress,round,player);
 const progress=wideChallengeProgress,matching=Boolean(shown&&progress&&round&&progress.round===round.number);
 const bits=matching?wideChallengeLabels.map((_,i)=>Boolean(progress.mask&(1<<i))):[];
 const count=bits.filter(Boolean).length;
 const active=matching&&round.phase==='active'&&player?.id===session.id&&player.alive===true;
 if(wideChallengeStrip&&wideChallengeStrip.hidden===active)wideChallengeStrip.hidden=!active;
 wideChallengeTarget=active&&frame.world?motion.nearestTrainingTarget?.(player,frame.world,progress.mask,frame.bonuses,frame.portals)??null:null;
 writeWideChallenge(wideChallengeGuide,wideChallengeTarget?
  'Ближайшая цель: '+wideChallengeTarget.label+' · '+wideChallengeTarget.direction:'');
 writeWideChallenge(wideChallengeHud,active?
  count+'/3 · '+wideChallengeLabels.map((name,i)=>name+(bits[i]?' ✓':'')).join(' · '):'');
 const finished=matching&&round.phase==='finished';
 writeWideChallenge(wideChallengeRecap,finished?'Бонусы: '+count+' из 3. '+
  (count===3?'Задание выполнено!':'Можешь попробовать ещё раз.'):'');
 if(wideChallengeRecap){
  const replay=finished?String(round.number):'';
  if((wideChallengeRecap.dataset.replay??'')!==replay)wideChallengeRecap.dataset.replay=replay;
 }
}
function resetWideChallenge(enabled=false){
 wideChallengeEnabled=enabled;wideChallengeProgress=null;
 paintWideChallenge(null);
}
function portalHopLabel(hop){
 if(!hop)return 'Прыжок через портал';
 return hop.from==='a'?'Портал: А → Б':'Портал: Б → А';
}
function trainingPortal(frame,id){
 const p=Array.isArray(frame?.portals)?frame.portals.find(p=>p?.id===id):null;
 return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=worldW&&p.y>=0&&p.y<=worldH?p:null;
}
function clearPortalVisual(){
 portalArrival=null;
 if(portalHud&&!portalHud.hidden)portalHud.hidden=true;
}
function resetPortalTracking(){
 portalRound=null;portalSerial=0;portalSnapPending=false;clearPortalVisual();
}
function snapPortalPose(){
 // Drop every sample from the entrance before accepting the exit.
 portalSnapPending=true;pose=null;view=null;frames.length=0;peerTimeline.reset();
}
function acceptPortalFrame(frame,player,restored,now){
 if(!wideTraining(session))return true;
 const number=frame.round?.number;
 const active=frame.round?.phase==='active'&&Number.isSafeInteger(number)&&player?.alive===true;
 if(!active){resetPortalTracking();return true;}
 const serial=Number.isSafeInteger(player.portalSerial)&&player.portalSerial>0?player.portalSerial:0;
 if(portalRound!==number){
  // A fresh tab or round starts from the first observed authoritative state.
  portalRound=number;portalSerial=serial;clearPortalVisual();
  if(serial>0)snapPortalPose();
  return true;
 }
 if(serial<portalSerial)return false;
 if(serial===portalSerial)return true;
 portalSerial=serial;snapPortalPose();
 if(!restored&&!document.hidden){
  const hop=observedPortalHop(player);
  portalArrival={x:player.x,y:player.y,at:now,...(hop?{hop}:{})};
 }else clearPortalVisual();
 return true;
}
function paintPortalJump(now){
 if(!portalArrival||now-portalArrival.at>=portalNoticeMs){clearPortalVisual();return;}
 if(!portalHud)portalHud=createPowerHud('portal-jump-hud','status');
 const label=portalHopLabel(portalArrival.hop);
 if(portalHud.textContent!==label)portalHud.textContent=label;
 if(portalHud.hidden)portalHud.hidden=false;
}

const lessonEntry=$('lesson-enter'),lessonHud=$('training-lesson'),lessonText=$('training-lesson-text'),lessonClose=$('training-lesson-close');
const lessonRecap=$('training-lesson-recap');
let lesson=null, lessonRun=null;
let shownLesson=null;
const lessonMessages={
 turn:'1/4 · Поверни змейку пальцем, мышью или стрелками.',
 food:'2/4 · Собери один огонёк.',
 boost:'3/4 · Коротко нажми «Рывок» или пробел, затем отпусти.',
 hazard:'4/4 · Не прижимайся к стенам и не врезайся в чужую змейку.'
};
const lessonSteps={turn:0,food:1,boost:2,hazard:3};
function lessonRecapText(run){
 const count='Действия: '+run.steps+' из 3.';
 if(run.outcome==='done')return 'Урок пройден. '+count;
 if(run.outcome==='skipped')return 'Подсказки пропущены. '+count;
 return 'Раунд закончился. '+count+' Урок можно повторить.';
}
function paintLessonRecap(round){
 if(!lessonRecap)return;
 const show=online&&!document.hidden&&session?.training===true&&session?.quick!==true&&
  round?.phase==='finished'&&lessonRun?.round===round.number;
 const text=show?lessonRecapText(lessonRun):'';
 if(lessonRecap.textContent!==text)lessonRecap.textContent=text;
 if(lessonRecap.hidden===show)lessonRecap.hidden=!show;
 const replay=show?String(round.number):'';
 if((lessonRecap.dataset.replay??'')!==replay)lessonRecap.dataset.replay=replay;
}
function paintTrainingLesson(frame,own){
 if(!lesson||!lessonHud||!lessonText||!lessonClose)return;
 const round=frame?.round;
 if(round?.phase==='active'&&own?.alive===true&&!gameInputPageActive()){parkTrainingLesson(true);return;}
 const practice=online&&!document.hidden&&session?.training===true&&round?.phase==='active'&&
  Number.isSafeInteger(round.number)&&round.number>0;
 const active=practice&&own?.alive===true,restoreFocus=document.activeElement===lessonClose;
 if(lessonHud.hasAttribute('data-awaiting-lesson'))lessonHud.removeAttribute('data-awaiting-lesson');
 // Only a new authoritative round starts another lesson. Failed starts,
 // duplicate snapshots, and reconnects in the same round don't rearm it.
 if(practice&&(!lessonRun||round.number>lessonRun.round)){
  lessonRun={round:round.number,steps:0,outcome:null};
  lesson.start();shownLesson=null;
 }
 if(active)lesson.observe({round:round.number,phase:round.phase,alive:own.alive,
  ack:own.ack,turn:own.turn,heading:own.heading,score:own.score,boost:own.boost});
 else if(round?.phase==='active')lesson.interrupt();
 const step=lesson.step();
 if(active&&lessonRun&&Object.prototype.hasOwnProperty.call(lessonSteps,step))lessonRun.steps=Math.max(lessonRun.steps,lessonSteps[step]);
 if(round?.phase==='settling'||round?.phase==='finished')lesson.stop();
 paintLessonRecap(round);
 lessonHud.hidden=!active||!step;
 if(lessonHud.hidden&&restoreFocus)focusArena();
 const held=step==='boost'&&lesson.boostHeld?.()===true;
 const key=held?'boost-held':step;
 if(key===shownLesson)return;
 shownLesson=key;
 const stageKey=step??'';
 if(lessonHud.dataset.step!==stageKey)lessonHud.dataset.step=stageKey;
 lessonText.textContent=held?(session?.arena==='ice'?
  '3/4 · Отпусти рывок. На льду сбрасывай скорость заранее, перед поворотом.':
  '3/4 · Теперь отпусти рывок, чтобы вернуть обычную скорость.'):lessonMessages[step]??'';
 lessonClose.textContent=step==='hazard'?'Понятно':'Пропустить';
}
function resetTrainingLesson(){
 lesson?.stop();lesson=null;lessonRun=null;shownLesson=null;
 if(lessonHud){lessonHud.hidden=true;lessonHud.removeAttribute('data-awaiting-lesson');}
 paintLessonRecap(null);
}
function parkTrainingLesson(linkLost=false){
 lesson?.interrupt();
 if(lessonHud){
  const show=linkLost&&!document.hidden&&session?.training===true&&lesson?.step()&&
   snapshot?.round?.phase==='active'&&snapshot.players.some(p=>p.id===session.id&&p.alive);
  lessonHud.hidden=!show;
  if(show){
   if(!lessonHud.hasAttribute('data-awaiting-lesson'))lessonHud.setAttribute('data-awaiting-lesson','');
   const text='Ждём связи. Подсказка вернётся, когда игра получит обновление.';
   if(lessonText.textContent!==text)lessonText.textContent=text;
   shownLesson=null;
  }else if(lessonHud.hasAttribute('data-awaiting-lesson'))lessonHud.removeAttribute('data-awaiting-lesson');
 }
 paintLessonRecap(null);
}
if(lessonClose)lessonClose.onclick=()=>{
 if(!lesson||!lessonRun||lessonHud.hidden)return;
 const done=lesson.step()==='hazard';
 lessonRun.outcome=done?'done':'skipped';
 if(done)lesson.finish();else lesson.skip();
 shownLesson=null;lessonHud.hidden=true;focusArena();
};

function friendCodeState(value){
 const code=value.trim().toUpperCase();
 if(!code)return {code,state:'create'};
 if(!/^[A-HJ-NP-Z2-9]+$/.test(code)||code.length>6)return {code,state:'invalid'};
 return {code,state:code.length===6?'ready':'partial'};
}
// Match the pasted-link rule: do not guess a room when a shared URL
// contains more than one room parameter, even if they look identical.
let ambiguousInvite=params.getAll('room').length>1;
if(!ambiguousInvite&&params.has('room'))form.elements.room.value=params.get('room').slice(0,24).toUpperCase();
function knownArenaName(arena){
 return arena==='ice'?'Лёд':arena==='night'?'Ночной биом':'';
}
let roomNeedsPassword=false,selectedDirectoryCode='',selectedDirectoryTitle='',selectedDirectoryNext=false,selectedDirectoryGone=false,selectedDirectoryBlock='',requestRoomDirectoryRefresh=null,showDirectoryAccessExpiry=null;
let checkingListedSelection=false;
const selectedRoomCheckingMessage='Проверяю комнату. Пароль останется в поле.';
const selectedRoomManualCheckMessage='Проверь комнату перед входом. Пароль останется в поле.';
const selectedRoomOfflineMessage='Нет связи. Пароль останется в поле до обновления списка.';
const selectedRoomUnconfirmedMessage='Не удалось подтвердить комнату. Обнови список; пароль останется в поле.';
const selectedRoomGoneMessage='Этой комнаты больше нет в списке. Выбери другую или очисти код.';
function setRoomPasswordVisible(visible){
 const password=form.elements.roomPassword,toggle=$('room-password-toggle');
 if(!password||!toggle)return;
 const type=visible?'text':'password',label=visible?'Скрыть пароль':'Показать пароль';
 if(password.type!==type)password.type=type;
 if(toggle.textContent!==label)toggle.textContent=label;
}
const syncArenaOption=()=>{
 const room=form.elements.room,{code,state}=ambiguousInvite?{code:'',state:'invalid'}:friendCodeState(room.value),joining=state!=='create';
 const listedSelection=state==='ready'&&code===selectedDirectoryCode;
 const gone=listedSelection&&selectedDirectoryGone;
 const checking=listedSelection&&!gone&&checkingListedSelection;
 const blocked=listedSelection?(checking?(checkingListedSelection==='offline'?
  selectedRoomOfflineMessage:checkingListedSelection==='unconfirmed'?
  selectedRoomUnconfirmedMessage:checkingListedSelection==='manual'||$('room-directory')?.open?
  selectedRoomCheckingMessage:selectedRoomManualCheckMessage):selectedDirectoryBlock):'';
 const queueing=!gone&&state==='ready'&&code===selectedDirectoryCode&&selectedDirectoryNext;
 $('arena-option').hidden=joining;form.elements.arena.disabled=joining||joiningRoom;
 const swap=$('arcade-arena-swap');if(swap)swap.disabled=joining||joiningRoom;
 paintTrainingLobbyRecord();
 $('mode-option').hidden=joining;form.elements.mode.disabled=joining;
 const name=form.elements.roomName;
 if(name){
  const showName=!joining&&form.elements.mode.value!=='training';
  $('room-name-option').hidden=!showName;name.disabled=!showName||joiningRoom;
 }
 const access=form.elements.roomAccess,password=form.elements.roomPassword;
 if(access&&password){
  const showAccess=!joining&&form.elements.mode.value!=='training';
  const showPassword=(showAccess&&access.value==='password')||(!gone&&state==='ready'&&roomNeedsPassword);
  $('room-access-option').hidden=!showAccess;
  access.disabled=!showAccess||joiningRoom;
  const visibility=$('room-access-note');
  const visibilityText=access.value==='open'?'Комнату будет видно в списке. Пароль для входа не нужен.':
   access.value==='password'?'Комнату будет видно в списке. Передай другу пароль отдельно.':
   'Эта комната не появится у друга в списке. Чтобы он её увидел, выбери «Открытая» или «С паролем».';
  if(visibility&&visibility.textContent!==visibilityText)visibility.textContent=visibilityText;
  const preview=$('room-listing-preview'),previewNote=$('room-listing-preview-note'),makeOpen=$('room-listing-make-open');
  if(preview&&previewNote&&makeOpen){
   const willList=access.value==='open'||access.value==='password';
   const previewText=!showAccess?'':!willList?'Скрытая комната. Друг не увидит её в списке: ему понадобится код или ссылка.':
    access.value==='password'?'В списке будут видны название и ник хозяина. Для входа нужен пароль.':
    'В списке будут видны название и ник хозяина. Присоединиться сможет любой, пока есть места.';
   preview.hidden=!showAccess;
   if(previewNote.textContent!==previewText)previewNote.textContent=previewText;
   makeOpen.hidden=!showAccess||willList;makeOpen.disabled=joiningRoom;
  }
  $('room-password-option').hidden=!showPassword;
  password.disabled=!showPassword;password.readOnly=joiningRoom;
  const toggle=$('room-password-toggle');
  if(toggle){
   toggle.hidden=!showPassword;toggle.disabled=joiningRoom;
   if(!showPassword||joiningRoom)setRoomPasswordVisible(false);
  }
  const back=$('room-password-back');
  if(back){back.hidden=!listedSelection||!showPassword;back.disabled=joiningRoom;}
  $('room-password-note').textContent=joining?'Попроси пароль у хозяина комнаты.':'От 6 до 64 символов. Не используй пароль аккаунта.';
  const target=$('room-password-target');
  if(target){
   const selected=showPassword&&joining&&code===selectedDirectoryCode?selectedDirectoryTitle:'';
   target.hidden=!selected;
   const title=target.querySelector('bdi');
   if(title.textContent!==selected)title.textContent=selected;
   password.setAttribute('aria-describedby',selected?'room-password-target room-password-note':'room-password-note');
  }
 }
 for(const id of ['join-shortcuts','join-lesson','shell-classic-button','arcade-hero','quick','solo']){
  const element=$(id);if(element)element.hidden=joining;
 }
 if(lessonEntry)lessonEntry.hidden=joining;
 if(wideEntry){
  wideEntry.hidden=joining;
  if(wideChallengeEntry){wideChallengeEntry.hidden=joining;wideChallengeEntry.disabled=joiningRoom;}
  const entry=wideEntry.closest('.wide-training-entry');if(entry)entry.hidden=joining;
 }
 const button=$('submit');
 button.textContent=queueing?'Записаться на следующий раунд':joining?'Войти в комнату':'Создать комнату';
 button.disabled=joiningRoom||gone||(!checking&&Boolean(blocked))||(joining&&state!=='ready');
 if(checking)button.setAttribute('aria-disabled','true');else button.removeAttribute('aria-disabled');
 const recheck=$('recheck-listed-room');
 if(recheck){
  recheck.hidden=!checking||joiningRoom;
  recheck.setAttribute('aria-disabled',String(checkingListedSelection==='manual'||navigator.onLine===false));
 }
 room.readOnly=joiningRoom;
 const clear=$('clear-friend-code');
 if(clear){clear.hidden=!joining;clear.disabled=joiningRoom;}
 const note=$('friend-code-note');
 if(note){
  note.hidden=!joining;
  if(joining)room.setAttribute('aria-describedby',note.id);
  else room.removeAttribute('aria-describedby');
  const message=ambiguousInvite?'В ссылке несколько кодов комнаты. Введи один код или сбрось приглашение.':gone?selectedRoomGoneMessage:blocked|| (state==='ready'?(queueing?
   (roomNeedsPassword?'Введи пароль комнаты, чтобы занять место в следующем раунде.':'Подтверди запись на следующий раунд.'):
   (roomNeedsPassword?'Введи пароль комнаты, затем нажми «Войти в комнату».':'Код готов. Нажми «Войти в комнату».')):
   state==='partial'?'Допиши код из 6 символов.':
   state==='invalid'?'Проверь код: 6 символов, без I, O, 0 и 1.':'');
  if(note.textContent!==message)note.textContent=message;
  if(state==='invalid')room.setAttribute('aria-invalid','true');
  else room.removeAttribute('aria-invalid');
 }
};
function editFriendCode(){
 checkingListedSelection=false;roomNeedsPassword=false;selectedDirectoryCode='';selectedDirectoryTitle='';selectedDirectoryNext=false;selectedDirectoryGone=false;selectedDirectoryBlock='';
 const password=form.elements.roomPassword;
 if(password){setRoomPasswordVisible(false);password.value='';password.removeAttribute('aria-invalid');}

 // A stale invitation must not beat the player's new room on refresh.
 const current=friendCodeState(form.elements.room.value).code;
 const invited=friendCodeState(params.get('room')??'').code;
 if(ambiguousInvite||!current||current!==invited)removeInviteParam();
 ambiguousInvite=false;
 lobbyMessage();syncArenaOption();
}
function roomCodeFromInviteLink(value,here){
 try{
  const url=new URL(value);
  if(!['http:','https:'].includes(url.protocol)||url.origin!==here.origin||
     url.pathname!==here.pathname||url.username||url.password)return null;
  const rooms=url.searchParams.getAll('room');
  if(rooms.length!==1)return null;
  const requested=friendCodeState(rooms[0]);
  return requested.state==='ready'?requested.code:null;
 }catch{return null;}
}
function pasteRoomInvite(event){
 if(joiningRoom||!event.clipboardData)return;
 const value=event.clipboardData.getData('text/plain').trim();
 // Ordinary code pastes retain browser editing behavior.
 if(!/^https?:\/\//i.test(value))return;
 event.preventDefault();
 const room=form.elements.room,code=value.length<=4096?roomCodeFromInviteLink(value,location):null;
 if(code){
  // Pasting the invitation for the room already selected is not a switch.
  // Keep its password draft and the directory's admission state.
  const current=friendCodeState(room.value);
  if(current.state!=='ready'||current.code!==code){room.value=code;editFriendCode();}
 }else{
  const note=$('friend-code-note');
  if(!note)return;
  note.textContent='Ссылка не принята. Код не изменился. Вставь код комнаты или ссылку с этой страницы игры.';
  note.hidden=false;room.setAttribute('aria-describedby',note.id);
 }
}
function removeInviteParam(){
 if(!params.has('room'))return;
 params.delete('room');
 const picked=params.toString();
 history.replaceState(history.state,'',location.pathname+(picked?'?'+picked:'')+location.hash);
}
const admissionProtocol={'X-Snake-Protocol':'1'};
const refreshHint='Эта версия игры устарела. Обнови страницу вручную.';
const drainHint='Сервер завершает текущие матчи. Новые раунды пока недоступны.';
const errors={next_round_unavailable:'Сейчас нельзя записаться на следующий раунд. Обнови список комнат.',invalid_room_name:'Название комнаты: до 32 символов, без управляющих символов и скобок < >.',invalid_room_access:'Этот тип доступа недоступен для выбранного режима.',invalid_room_password:'Пароль комнаты должен содержать от 6 до 64 символов.',room_password_busy:'Сервер проверяет другие пароли. Попробуй ещё раз чуть позже.',client_upgrade_required:refreshHint,invalid_arena:'Выбери одну из доступных арен.',invalid_practice:'Большая арена доступна только в отдельном локальном тесте.',room_not_found:'Комната не найдена или уже закрылась.',invalid_room:'Проверь код: ровно 6 символов.',room_full:'Комната уже заполнена.',room_limit:'Сейчас нельзя открыть новую комнату.',server_draining:drainHint,join_rate:'Слишком много попыток. Подожди минуту.',session_unavailable:'Сессия истекла. Зайди заново.',already_streaming:'Эта сессия уже открыта.',round_in_progress:'Раунд уже идёт. Войди после его окончания.',not_host:'Раунд запускает создатель комнаты.',roster_changed:'Состав комнаты изменился. Проверь список и нажми ещё раз.',settlement_pending:'Сохраняем итог предыдущего раунда.'};
let session=null, controller=null, snapshot=null, seq=0, angle=0, boosting=false, online=false;
const roomActionFlights=new Map();
let startProblem=null;
let shownFinal=null;
const roundAnnouncement=$('round-announcement');
let announcedFinal=null,announcedDeadline=null;
let queue=null, latestAt=0, pose=null, frameAt=null, arenaFrame=null;
// A previously cached motion module must not break the controls or game.
const frameMeter=motion.makeFrameMeter?.();
const frameTimingMeter=motion.makeFrameTimingMeter?.(),frameDetail=$("frame-detail");
const trainingAckMeter=motion.makeTrainingAckMeter?.();
const frameReportPanel=$('frame-report-panel'),frameReportField=$('frame-report'),
 frameReportCopy=$('frame-report-copy'),frameReportFeedback=$('frame-report-feedback');
const openTrainingReport=$('open-training-report'),frameReportDiscard=$('frame-report-discard');
const frameReportSettings=frameReportPanel?.closest('details');
let lastFrameReport='',shownFrameReport='',lastFrameWindow='',framePauseCount=0,framePauseMax=0,frameReportRevision=0,trainingAckBoundary=0;
let frameReportIdentity='',recentFrameWindows=[],recentFrameWindowKey='';
let trainingFeedGapCount=0;
function recordTrainingFeedGap(){
 if(!preferences.frameDetail||session?.training!==true||session.quick||snapshot?.round?.phase!=='active'||
   !snapshot.players.some(player=>player.id===session.id&&player.alive===true))return;
 trainingFeedGapCount=Math.min(9999,trainingFeedGapCount+1);
 updateLocalFrameReport();
}
const trainingWireCounts=[0,0,0,0];
function recordTrainingWire(frame,seat,kind){
 if(!preferences.frameDetail||seat!==session||seat?.training!==true||seat.quick||!online||
   document.hidden||quickPageParked||deviceControlsUnavailable()||frame.round?.phase!=='active'||
   !frame.players.some(player=>player.id===seat.id&&player.alive===true))return;
 kind??=Object.prototype.hasOwnProperty.call(frame,'wire')?'unknown':'ordinary';
 const slot=kind==='ordinary'?0:kind==='pairs16-v2'?1:kind==='deltas8-v3'?2:3;
 trainingWireCounts[slot]=Math.min(9999,trainingWireCounts[slot]+1);
}
function trainingWireSummary(){
 const [ordinary,v2,v3,unknown]=trainingWireCounts;
 if(!ordinary&&!v2&&!v3&&!unknown)return '';
 return 'Принятые обновления: обычные '+ordinary+' · V2 '+v2+' · V3 '+v3+(unknown?' · формат не определён '+unknown:'')+'.';
}
function captureFrameReportIdentity(){
 const label=value=>typeof value==='string'&&/^[0-9a-f]{16}$/.test(value)?value:'не определён';
 return 'Формат отчёта: training-v2 · Клиент: '+label(TRAINING_REPORT_UI_BUILD)+
  ' · Модуль замера: '+label(motion.TRAINING_REPORT_MOTION_BUILD);
}
function sameFrameTimingContext(prior,width,height,buffer,density,quiet,light,compactPortrait,orientation,minimap){
 return Boolean(prior&&prior.width===width&&prior.height===height&&prior.bufferW===buffer.width&&
  prior.bufferH===buffer.height&&prior.density===density&&prior.quiet===quiet&&prior.light===light&&
  prior.compactPortrait===compactPortrait&&prior.orientation===orientation&&prior.minimap===minimap);
}
function trainingFrameSetting(frame,seat,wide,challenge){
 const arena=frame?.arena??seat?.arena;
 const name=arena==='ice'?'Лёд':arena==='night'?'Ночной биом':null;
 const {width,height}=frame?.world??{};
 if(!name||![width,height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=8192))return '';
 const kind=wide?(challenge?'Большая арена · задание с бонусами':'Большая арена'):'Обычная тренировка';
 return 'Тренировка: '+kind+' · '+name+' · поле '+width+'×'+height+' ед.';
}
function makeLocalFrameReport(sample,geometry,buffer,density,light,quiet,scene='',setup=null){
 if(![sample?.p95,sample?.fps,geometry?.width,geometry?.height,buffer?.width,buffer?.height,density]
   .every(x=>Number.isFinite(x)&&x>0))return '';
 const scale=(pixels,cssPixels)=>(pixels/cssPixels).toFixed(2).replace('.',',');
 const count=Number.isSafeInteger(sample.intervals)&&sample.intervals>0&&Number.isSafeInteger(sample.over50)&&sample.over50>=0&&sample.over50<=sample.intervals?
   ' из '+sample.intervals:'';
 const {between7And10:fast,between15And19:regular,intervals}=sample;
 const hasBuckets=[fast,regular,intervals].every(n=>Number.isSafeInteger(n)&&n>=0)&&
  intervals>0&&fast<=intervals&&regular<=intervals-fast;
 const orientation=setup?.orientation==='portrait'?'вертикальная':setup?.orientation==='landscape'?'горизонтальная':'';
 const map=setup?.minimap==='off'?'выключена':setup?.minimap==='always'?'на всех экранах':setup?.minimap==='auto'?'авто':'';
 return ['Змейка.io · замер в тренировке',
  ...(scene?[scene]:[]),
  'Размер арены на странице: '+Math.round(geometry.width)+'×'+Math.round(geometry.height)+' CSS px',
  'Буфер отрисовки: '+buffer.width+'×'+buffer.height+' px · DPR '+(Math.round(density*100)/100),
  'Фактический масштаб буфера: '+scale(buffer.width,geometry.width)+'× по ширине, '+scale(buffer.height,geometry.height)+'× по высоте. DPR сообщает браузер.',
  'Экономная графика: '+(light?'включена':'выключена'),
  ...(orientation?['Ориентация страницы: '+orientation]:[]),
  ...(map?['Мини-карта: '+map]:[]),
  ...(typeof quiet==='boolean'?['Эффекты: '+(quiet?'уменьшены':'обычные')]:[]),
  'Оценка браузерных кадров/с: '+sample.fps+' · 95% интервалов ≤ '+sample.p95+' мс',
  ...([sample.p50,sample.p99,sample.max,sample.over50].every(Number.isFinite)?
   ['Интервалы: медиана '+sample.p50+' мс · p99 '+sample.p99+' мс · максимум '+sample.max+' мс · >50 мс: '+sample.over50+count+'.']:[]),
  ...(hasBuckets?['Интервалы браузера: 7–10 мс — '+fast+' · 15–19 мс — '+regular+
   ' · остальные — '+(intervals-fast-regular)+' · всего '+intervals+'.']:[]),
  'Окно: 3 с. Это не частота экрана и не пинг.'].join('\n');
}
function appendFrameWindow(prior,priorKey,key,sample){
 if(typeof key!=='string'||!key||![sample?.fps,sample?.p95,sample?.intervals,sample?.over50].every(Number.isSafeInteger)||
    sample.fps<1||sample.p95<1||sample.intervals<1||sample.over50<0||sample.over50>sample.intervals)return null;
 const reading={fps:sample.fps,p95:sample.p95,intervals:sample.intervals,over50:sample.over50};
 const same=priorKey===key?prior:[];
 return [...same.slice(-2),reading];
}
function recentFrameWindowSummary(records){
 if(records.length<2)return '';
 return '\nПоследние окна по 3 с в тех же условиях (включая замер выше): '+records.length+'.\n'+
  records.map(({fps,p95,intervals,over50},index)=>'Окно '+(index+1)+': '+fps+' кадров/с · p95 '+p95+
   ' мс · >50 мс: '+over50+' из '+intervals+'.').join('\n');
}
function updateLocalFrameReport(){
 const summary=lastFrameWindow||'Змейка.io · замер в тренировке\nНет завершённого окна 3 с. Это не частота экрана и не пинг.';
 lastFrameReport=summary+recentFrameWindowSummary(recentFrameWindows)+'\nПаузы на переднем плане (>500 мс): '+framePauseCount+
  (framePauseCount?' · самая длинная '+framePauseMax+' мс.':'.')+
  (trainingFeedGapCount?'\nПаузы без принятого обновления (от 600 мс): '+trainingFeedGapCount+
    (trainingFeedGapCount===9999?'+.':'.'):'');
}
function trainingAckLabel(n){
 const ending=n%100,digit=n%10;
 if(ending>=11&&ending<=14)return 'подтверждений';
 return digit===1?'подтверждение':digit>=2&&digit<=4?'подтверждения':'подтверждений';
}
function syncFrameReportShortcut(){
 if(openTrainingReport)openTrainingReport.hidden=!shownFrameReport||!frameReportSettings||frameReportSettings.open;
}
function showLocalFrameReport(){
 if(!frameReportPanel||!frameReportField)return;
 const ack=trainingAckMeter?.summary(),wire=trainingWireSummary();
 if((ack||wire)&&!lastFrameReport)updateLocalFrameReport();
 const fresh=lastFrameReport+(ack?'\nОтклик игры: '+ack.count+' '+trainingAckLabel(ack.count)+' · медиана '+ack.p50+' мс · p95 '+ack.p95+
  ' мс · максимум '+ack.max+' мс. Это не пинг.':'')+(wire?'\n'+wire:'');
 // Only actual evidence replaces the previous report. Simply entering a
 // room or leaving a new training session before it starts produces none.
 if(fresh)shownFrameReport=frameReportIdentity?fresh.replace('\n','\n'+frameReportIdentity+'\n'):fresh;
 frameReportPanel.hidden=!shownFrameReport;
 frameReportField.value=shownFrameReport;syncFrameReportShortcut();
 if(frameReportFeedback)frameReportFeedback.textContent='';
}
function resetLocalFrameReport({discard=false}={}){
 if(discard)shownFrameReport='';
 frameReportRevision++;lastFrameReport=lastFrameWindow='';framePauseCount=framePauseMax=0;recentFrameWindows=[];recentFrameWindowKey='';trainingAckMeter?.reset();
 trainingWireCounts.fill(0);trainingFeedGapCount=0;frameReportIdentity=captureFrameReportIdentity();showLocalFrameReport();
}
frameReportSettings?.addEventListener('toggle',()=>{
 if(!frameReportSettings.open){
  frameReportRevision++;
  if(frameReportFeedback)frameReportFeedback.textContent='';
 }
 syncFrameReportShortcut();
});
openTrainingReport?.addEventListener('click',event=>{
 if(event.isTrusted!==true||session||!shownFrameReport||!frameReportSettings||openTrainingReport.hidden)return;
 frameReportSettings.open=true;
 syncFrameReportShortcut();
 (frameReportCopy??frameReportField)?.focus();
});
frameReportDiscard?.addEventListener('click',event=>{
 if(event.isTrusted!==true||session||!shownFrameReport||frameReportPanel?.hidden)return;
 frameReportSettings?.querySelector('summary')?.focus();
 resetLocalFrameReport({discard:true}); // Cancels late copy feedback, not a copy already requested.
});
frameReportCopy?.addEventListener('click',async event=>{
 if(event.isTrusted!==true||session||document.hidden||quickPageParked||!shownFrameReport||!frameReportField||frameReportPanel?.hidden||frameReportSettings?.open===false)return;
 const revision=++frameReportRevision,value=shownFrameReport;
 let timer,copied=false;
 try{
  copied=await Promise.race([Promise.resolve(navigator.clipboard.writeText(value)).then(()=>true),
   new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1500);})]);
 }catch{/* The visible read-only field still supports manual copy. */}
 finally{clearTimeout(timer);}
 if(revision!==frameReportRevision||session||document.hidden||quickPageParked||value!==shownFrameReport||!frameReportFeedback||frameReportSettings?.open===false)return;
 frameReportFeedback.textContent=copied?'Замер скопирован.':'Скопируй замер вручную из поля выше.';
 if(!copied&&document.activeElement===frameReportCopy){frameReportField.focus({preventScroll:true});frameReportField.select();}
});
// An older recovery module or document can still play without the optional hint.
const linkQuality=recovery.makeLinkQuality?.(),snapshotLag=recovery.makeSnapshotLag?.();
const snapshotCadence=recovery.makeSnapshotCadence?.();
const linkHint=(linkQuality||snapshotLag||snapshotCadence)?document.getElementById('link-quality'):null;
let linkEpoch=null,linkSince=0,linkExpiry=null,linkMeasuredAt=0,lagWarning=false,ackWarning=false,cadenceWarning=false;
function paintLinkQuality(){
 if(!linkHint)return;
 const text=lagWarning?'Обновления игры запаздывают':cadenceWarning?'Редкие обновления игры':ackWarning?'Отклик высокий':'';
 if(linkHint.textContent!==text)linkHint.textContent=text;
}
function resetLinkQuality(){
 clearTimeout(linkExpiry);linkExpiry=null;
 linkQuality?.reset();snapshotLag?.reset();snapshotCadence?.reset();linkEpoch=null;linkSince=0;linkMeasuredAt=0;
 lagWarning=ackWarning=cadenceWarning=false;paintLinkQuality();
}
function linkScope(obj,s){
 if(!online||document.hidden||quickPageParked||deviceControlsUnavailable())return null;
 const ownsAlive=obj.players.some(p=>p.id===s.id&&p.alive);
 if(!ownsAlive)return null;
 if(s.mode==='sandbox')return 'sandbox';
 return obj.round?.phase==='active'&&Number.isSafeInteger(obj.round.number)&&obj.round.number>0?obj.round.number:null;
}
function syncLinkQuality(obj,s,ack,restored){
 if(!linkHint)return;
 const scope=linkScope(obj,s);
 const epoch=scope===null?null:s.room+'/'+s.id+'/'+scope;
 if(restored||epoch!==linkEpoch){
  resetLinkQuality();
  linkEpoch=epoch;linkSince=performance.now();
 }
 if(epoch===null)return;
 const now=performance.now();
 lagWarning=snapshotLag?.observe(obj.tick,now)??false;
 cadenceWarning=snapshotCadence?.observe(obj.tick,now)??false;
 if(linkQuality&&ack&&ack.scope===scope&&ack.sentAt>=linkSince){
  linkMeasuredAt=now;
  ackWarning=linkQuality.observe(ack.ms,now);
  if(!ackWarning){clearTimeout(linkExpiry);linkExpiry=null;}
  else if(linkExpiry===null)linkExpiry=setTimeout(expireLinkQuality,5000);
 }
 paintLinkQuality();
}
function expireLinkQuality(){
 const now=performance.now();
 if(!linkQuality.high(now)){linkExpiry=null;ackWarning=false;paintLinkQuality();return;}
 // A current warning is checked without adding timers per tick or per input.
 linkExpiry=setTimeout(expireLinkQuality,Math.max(1,5000-(now-linkMeasuredAt)));
}
const frames=[],peerTimeline=makePeerTimeline();
const quickWaitUi=$('quick-wait'),quickElapsed=$('quick-elapsed');
const quickTraining=$('quick-training'),quickOffer=$('quick-offer'),quickRooms=$('quick-rooms'),quickExitStatus=$('quick-exit-status');
const quickWaitOfferMs=20_000,quickWaitFreshnessMs=1500;
let quickWait=null,quickWaitTimer=null,quickTrainingFlight=null,quickPageParked=false;
let quickRematchFlight=null;
function cancelQuickContinuation(){
 // Still reconcile the committed leave, but no secondary action can
 // carry over a tab park or network loss while the reply is pending.
 for(const flight of [quickTrainingFlight,quickRematchFlight])if(flight)flight.followUp=false;
}
const canFollowQuickExit=flight=>flight.followUp&&!document.hidden&&!quickPageParked&&navigator.onLine!==false;
function confirmedSoloQuick(){
 return Boolean(session?.quick&&snapshot?.round?.phase==='waiting'&&snapshot.players.length===1&&
   snapshot.players[0].id===session.id&&!snapshot.players[0].bot);
}
function quickWaitingAlone(){
 return confirmedSoloQuick()&&online&&!document.hidden&&!quickPageParked&&navigator.onLine!==false&&
  performance.now()-latestAt<quickWaitFreshnessMs;
}
function hideQuickWait(){
 const wasFocused=(quickTraining&&document.activeElement===quickTraining)||(quickRooms&&document.activeElement===quickRooms);
 clearTimeout(quickWaitTimer);quickWaitTimer=null;
 if(quickWaitUi)quickWaitUi.hidden=true;
 if(quickTraining)quickTraining.hidden=true;
 if(quickRooms)quickRooms.hidden=true;
 if(quickExitStatus)quickExitStatus.textContent='';
 if(quickOffer)quickOffer.textContent='';
 if(wasFocused)focusArena();
}
function resetQuickWait(){
 quickWait=null;hideQuickWait();
}
function elapsedQuickWait(wait,now=performance.now()){
 return wait.elapsed+(wait.segmentAt===null?0:Math.max(0,now-wait.segmentAt));
}
function pauseQuickWait(now=performance.now()){
 if(!quickWait||quickWait.seat!==session){resetQuickWait();return;}
 if(quickWait.segmentAt===null)return;
 quickWait.elapsed=elapsedQuickWait(quickWait,now);quickWait.segmentAt=null;
 quickWait.revision++;hideQuickWait();
}
function renderQuickWait(wait,revision){
 if(quickWait!==wait||wait.revision!==revision)return; // A prior seat or paused segment cannot paint.
 quickWaitTimer=null;
 if(wait.seat!==session||!confirmedSoloQuick()){resetQuickWait();return;}
 const now=performance.now();
 if(!quickWaitingAlone()){pauseQuickWait(now-latestAt>=quickWaitFreshnessMs?latestAt:now);return;}
 const elapsed=elapsedQuickWait(wait,latestAt),seconds=Math.floor(elapsed/1000);
 const label=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
 if(quickElapsed.textContent!==label)quickElapsed.textContent=label;
 if(elapsed>=quickWaitOfferMs&&quickTraining.hidden){
  quickTraining.hidden=false;
  quickOffer.textContent='Можно продолжить поиск или открыть тренировку.';
 }
 quickWaitTimer=setTimeout(()=>renderQuickWait(wait,revision),Math.min(1000-elapsedQuickWait(wait,now)%1000,Math.max(1,latestAt+quickWaitFreshnessMs-now)));
}
function observeQuickWait(){
 // A mixed old document may omit the optional section; leave the static
 // waiting overlay and ordinary Cancel intact rather than failing startup.
 if(!quickWaitUi||!quickElapsed||!quickTraining||!quickOffer)return;
 if(!confirmedSoloQuick()){
  if(quickWait)resetQuickWait();
  return;
 }
 if(!quickWaitingAlone()){if(quickWait)pauseQuickWait();return;}
 if(quickWait?.seat!==session)quickWait={seat:session,elapsed:0,segmentAt:null,revision:0,lastConfirmedAt:latestAt};
 // A new frame may arrive before a parked timer runs. Retire that gap
 // before updating the timestamp, and never count it as connected wait.
 if(quickWait.segmentAt!==null&&latestAt-quickWait.lastConfirmedAt>=quickWaitFreshnessMs)
  pauseQuickWait(quickWait.lastConfirmedAt);
 quickWait.lastConfirmedAt=latestAt;
 if(quickWait.segmentAt!==null)return;
 quickWait.segmentAt=performance.now();
 quickWaitUi.hidden=false;if(quickRooms)quickRooms.hidden=false;renderQuickWait(quickWait,++quickWait.revision);
}
async function quickRecoveryCanContinue(seat,stillCurrent){
 const flight=quickTrainingFlight?.seat===seat?quickTrainingFlight:quickRematchFlight;
 if(flight?.seat===seat)await flight.settled;
 return stillCurrent();
}
const inputSent=new Map();let responseMs=null,lastAck=0,displayedAt=0;
function resetGameResponse(){
 inputSent.clear();responseMs=null;displayedAt=0;
 $('response').textContent='Отклик игры …';
}
let foodLayer=null,gridLayer=null,viewport=null,foodAt=null,foodDeferred=false,view=null,trackedPointer=null;
let minimapAnchor=0; // 0: top right, 1: top left.
const portrait=matchMedia('(max-width: 720px) and (orientation: portrait)');
const arenaOrientation=matchMedia('(orientation: portrait)');
let worldW=1024,worldH=704;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const preferencesKey='snake.preferences.v1';
const preferenceStorageIssues=new Set(),preferenceStorageNotice=$('settings-storage-status');
function markPreferenceStorage(key,operation,ok){
 const name=key+':'+operation;
 if(ok)preferenceStorageIssues.delete(name);else preferenceStorageIssues.add(name);
 if(preferenceStorageNotice)preferenceStorageNotice.hidden=preferenceStorageIssues.size===0;
}
function readLocalSetting(key){
 let raw;
 try{raw=localStorage.getItem(key);}catch{markPreferenceStorage(key,'read',false);return null;}
 markPreferenceStorage(key,'read',true);
 try{return JSON.parse(raw);}catch{return null;}
}
function saveLocalSetting(key,value){
 try{localStorage.setItem(key,JSON.stringify(value));}
 catch{markPreferenceStorage(key,'write',false);return;}
 markPreferenceStorage(key,'write',true);
}
const minimapPreference=value=>value==='always'||value==='off'?value:'auto';
const readPreferences=()=>{
 const p=readLocalSetting(preferencesKey);
 return {reduce:p?.reduce===true,left:p?.left===true,lightRender:p?.lightRender===true,frameDetail:p?.frameDetail===true,touchAim:p?.touchAim===true,minimap:minimapPreference(p?.minimap)};
};
const practiceBestKey='snake.training-best.v1',practiceBestNote=$('training-best-note');
const practiceBestPreview=$('training-best-preview'),arenaPreferenceKey='snake.play-arena.v1';
let practiceBestMemory={},practiceBestShown=null;
function refreshPracticeBestMemory(replace=false){
 if(!motion.mergeTrainingBest)return;
 const stored=readLocalSetting(practiceBestKey);
 practiceBestMemory=motion.mergeTrainingBest(replace?null:practiceBestMemory,stored);
}
function paintTrainingLobbyRecord(){
 if(!practiceBestPreview)return;
 const arena=form.elements.arena.value,name=knownArenaName(arena);
 const score=practiceBestMemory[arena]??0,any=Boolean(practiceBestMemory.night||practiceBestMemory.ice);
 const show=Boolean(name&&any&&!$('arena-option').hidden);
 const temporary=preferenceStorageIssues.has(practiceBestKey+':read')||preferenceStorageIssues.has(practiceBestKey+':write');
 const text=show?(score?'Рекорд тренировки · '+name+': '+score+' ед.'+(temporary?' (в этой вкладке)':''):
  name+': пока без личного рекорда'):'';
 if(practiceBestPreview.textContent!==text)practiceBestPreview.textContent=text;
 practiceBestPreview.hidden=!show;
}
let preferences=readPreferences(),quietEffects=false,lobbyTrigger=null;
const reduceInput=$('pref-reduce'),leftInput=$('pref-left'),boostControl=$('boost');
const lightRenderInput=$('pref-light-render'),frameDetailInput=$('pref-frame-detail'),touchAimInput=$('pref-touch-aim');
const minimapInput=$('pref-minimap');
const measuredTraining=$('open-measured-training');
const touchAimMarker=$('touch-aim-marker');
const boostBar=boostControl.parentElement;
function applyPreferences(){
 reduceInput.checked=preferences.reduce;leftInput.checked=preferences.left;
 if(lightRenderInput)lightRenderInput.checked=preferences.lightRender;
 if(frameDetailInput)frameDetailInput.checked=preferences.frameDetail;
 if(touchAimInput)touchAimInput.checked=preferences.touchAim;
 if(minimapInput)minimapInput.value=preferences.minimap;
 quietEffects=reduced.matches||preferences.reduce;
 document.documentElement.toggleAttribute('data-snake-quiet',quietEffects);
 if(preferences.left&&boostBar.firstElementChild!==boostControl)boostBar.prepend(boostControl);
 if(!preferences.left&&boostBar.lastElementChild!==boostControl)boostBar.append(boostControl);
}
function savePreferences(){
 const before=preferences.lightRender,detailBefore=preferences.frameDetail;
 preferences={reduce:reduceInput.checked,left:leftInput.checked,
  lightRender:lightRenderInput?lightRenderInput.checked:before,
  frameDetail:frameDetailInput?frameDetailInput.checked:detailBefore,
  touchAim:touchAimInput?touchAimInput.checked:preferences.touchAim,
  minimap:minimapInput?minimapPreference(minimapInput.value):preferences.minimap};
 saveLocalSetting(preferencesKey,preferences);
 applyPreferences();
 if(before!==preferences.lightRender&&session)syncViewport();
 if(detailBefore!==preferences.frameDetail)resetFrameTiming();
}
reduceInput.addEventListener('change',savePreferences);
leftInput.addEventListener('change',savePreferences);
lightRenderInput?.addEventListener('change',savePreferences);
frameDetailInput?.addEventListener('change',savePreferences);
touchAimInput?.addEventListener('change',savePreferences);
minimapInput?.addEventListener('change',savePreferences);
function watchMediaQuery(query,listener){
 // Older Safari exposes addListener, not the EventTarget method.
 if(typeof query.addEventListener==='function')query.addEventListener('change',listener);
 else query.addListener?.(listener);
}
watchMediaQuery(reduced,applyPreferences);
applyPreferences();
function focusArena(){canvas.focus({preventScroll:true});}
const audioKey='snake.audio.v1',audioDefaults=Object.freeze({muted:false,effects:.55,music:.24});
const muteInput=$('pref-mute'),effectsInput=$('pref-effects'),musicInput=$('pref-music');
const audioControls=Boolean(muteInput&&effectsInput&&musicInput);
let audio=null,audioEvents=null,pageDiscarded=false;
const soundTest=$('pref-sound-test'),soundTestStatus=$('pref-sound-test-status');
const soundTestPanel=soundTest?.closest?.('details');
let soundTestAttempt=0,audioLoadFinished=false;
function saySoundTest(message){
 if(soundTestStatus&&soundTestStatus.textContent!==message)soundTestStatus.textContent=message;
}
function cancelSoundTest(){
 soundTestAttempt++;saySoundTest('');
}
async function previewGameSound(event){
 if(event.isTrusted!==true||document.hidden||session||joiningRoom||!audioControls||soundTestPanel?.open===false)return;
 const attempt=++soundTestAttempt,engine=audio;
 if(muteInput.checked){saySoundTest('Звук выключен. Включи его, чтобы проверить.');return;}
 if(Number(effectsInput.value)===0){saySoundTest('Громкость эффектов на нуле. Подними её, чтобы проверить звук.');return;}
 if(!engine){
  saySoundTest(audioLoadFinished?'Звуки игры здесь недоступны.':'Звуки ещё загружаются. Попробуй чуть позже.');
  return;
 }
 saySoundTest('Проверяю звук…');
 let deadline,ready=false;
 try{
  // Start unlock in the gesture itself. A late resume after timeout does
  // not play old previews, and a later deliberate test can try again.
  ready=await Promise.race([engine.unlock(event),new Promise(resolve=>{deadline=setTimeout(()=>resolve(false),1500);})]);
 }catch{/* Leave the match, controls and saved preferences unaffected. */}
 finally{clearTimeout(deadline);}
 if(attempt!==soundTestAttempt||engine!==audio||document.hidden||session||joiningRoom||soundTestPanel?.open===false)return;
 const played=ready&&optionalAudio(()=>engine.cue('food'));
 saySoundTest(played?'Тестовый сигнал запущен. Если его не слышно, проверь громкость устройства.':
  'Тестовый сигнал не запустился. Можно попробовать ещё раз.');
}
soundTest?.addEventListener('click',previewGameSound);
soundTestPanel?.addEventListener('toggle',()=>{if(!soundTestPanel.open)cancelSoundTest();});
function optionalAudio(action){try{return action();}catch{/* Audio never interrupts the game. */}}
const audioLevel=(n,fallback)=>typeof n==='number'&&Number.isFinite(n)?Math.min(1,Math.max(0,n)):fallback;
function readAudioSettings(){
 const p=readLocalSetting(audioKey);
 return {muted:p?.muted===true,effects:audioLevel(p?.effects,audioDefaults.effects),
         music:audioLevel(p?.music,audioDefaults.music)};
}
function settingsFromControls(){
 return {muted:muteInput.checked,effects:Number(effectsInput.value)/100,music:Number(musicInput.value)/100};
}
function applyAudioSettings(p){
 if(!audioControls)return;
 cancelSoundTest();
 muteInput.checked=p.muted;effectsInput.value=Math.round(p.effects*100);musicInput.value=Math.round(p.music*100);
 optionalAudio(()=>audio?.setSettings(p));
}
function saveAudioSettings(){
 cancelSoundTest();
 const p=settingsFromControls();
 optionalAudio(()=>audio?.setSettings(p));
 saveLocalSetting(audioKey,p);
}
if(audioControls){
 applyAudioSettings(readAudioSettings());
 muteInput.addEventListener('change',saveAudioSettings);
 for(const control of [effectsInput,musicInput])control.addEventListener('input',saveAudioSettings);
 // The arena must work even when an optional audio file is missing or a browser
 // cannot run it. Loading modules creates neither an AudioContext nor a cue.
 Promise.all([import('./audio.js'),import('./audio-events.js')]).then(([engine,events])=>{
  if(pageDiscarded)return;
  audio=engine.createGameAudio();audioEvents=events.createAudioEvents();
  audio.setSettings(settingsFromControls());audio.setVisible(!document.hidden);
 }).catch(()=>{audio=null;audioEvents=null;}).finally(()=>{audioLoadFinished=true;});
}
function unlockGameAudio(event){
 if(audioControls&&audio&&!muteInput.checked&&(Number(effectsInput.value)>0||Number(musicInput.value)>0))
   optionalAudio(()=>{void audio.unlock(event);});
}
const soundButton='#submit,#solo,#quick,#quick-training,#round-start:not([aria-disabled=true]),#respawn:not([aria-disabled=true]),#boost,#pref-mute,#pref-effects,#pref-music,.room-entry:not([aria-disabled=true]),#room-ready-toggle:not([aria-disabled=true])';
document.addEventListener('click',e=>{if(e.target?.closest?.(soundButton))unlockGameAudio(e);},true);
document.addEventListener('pointerup',e=>{if(e.target===canvas||e.target===boostControl||e.target===effectsInput||e.target===musicInput)unlockGameAudio(e);},true);
document.addEventListener('keydown',e=>{
 if(e.target===canvas||e.target===boostControl||e.target===muteInput||e.target===effectsInput||e.target===musicInput)
   unlockGameAudio(e);
},true);
const setAudioVisible=()=>{if(document.hidden)cancelSoundTest();resetAudioFrame();optionalAudio(()=>audio?.setVisible(!document.hidden));};
document.addEventListener('visibilitychange',setAudioVisible);
addEventListener('pagehide',e=>{
 cancelSoundTest();resetLinkQuality();
 if(!e.persisted)pageDiscarded=true;
 optionalAudio(()=>{audio?.setVisible(false);if(pageDiscarded)audio?.dispose();});
});
addEventListener('pageshow',()=>{resetLinkQuality();setAudioVisible();});
addEventListener('storage',e=>{if(e.key===audioKey||e.key===null)applyAudioSettings(readAudioSettings());});

// An embedded purchase's native confirm click can unlock the same audio context;
// an acknowledged, newly applied receipt is the only purchase cue source.
// These controls belong only to the optional unified shell, not the standalone arena.
const soundShop=document.getElementById('shell-profile'),soundShopFrame=document.getElementById('shell-profile-frame');
soundShopFrame?.addEventListener('load',()=>{
 if(!soundShop?.open)return;
 try{
  const inner=soundShopFrame.contentDocument;
  if(!inner||inner.location.origin!==location.origin||inner.location.pathname!=='/profile')return;
  inner.getElementById('shop-accept')?.addEventListener('click',unlockGameAudio,true);
 }catch{/* No access to an unexpected document; gameplay unaffected. */}
});
addEventListener('message',e=>{
 if(soundShop?.open&&e.origin===location.origin&&e.source===soundShopFrame?.contentWindow&&e.data?.type==='snake-skin-purchased')
   optionalAudio(()=>audio?.cue('purchase'));
});
function parkSnapshotMusic(){optionalAudio(()=>audio?.setPlaying(false));}
function resetAudioFrame(){optionalAudio(()=>audioEvents?.reset());parkSnapshotMusic();}
function playSnapshotAudio(obj,s,restored){
 if(!audio||!audioEvents||deviceControlsUnavailable())return;
 optionalAudio(()=>{
  if(restored)resetAudioFrame();
  const own=obj.players.find(p=>p.id===s.id);
  audio.setPlaying(!document.hidden&&own?.alive===true&&(s.mode==='sandbox'||obj.round?.phase==='active'));
  for(const cue of audioEvents.observe(obj,s,performance.now()))audio.cue(...cue);
 });
}
let priorAlive=new Map(),impactRound='';const impacts=[];
const foodBursts=[];
function canvasContext(){
 try{
  const c=document.createElement('canvas');c.width=worldW;c.height=worldH;
  const g=c.getContext('2d');
  if(!g)return null;
  g.setTransform(c.width/worldW,0,0,c.height/worldH,0,0);
  return {c,g};
 }catch{return null;} // Optional cache allocation can fail on a constrained browser.
}
function presentationSize(rect,density,worldWidth,light){
 const dpr=Math.min(light?1:2,Number.isFinite(density)&&density>0?density:1);
 return {width:Math.max(1,Math.min(worldWidth,Math.round(rect.width*dpr))),
  height:Math.max(1,Math.min(1250,Math.round(rect.height*dpr)))};
}
function syncViewport(){
 const rect=canvas.getBoundingClientRect();
 if(!rect.width||!rect.height)return;
 if(viewport&&touchAimMarker?.hidden===false&&['width','height','left','top'].some(key=>Math.abs(viewport[key]-rect[key])>=1))hideTouchAim();
 viewport=rect;
 const {width:w,height:h}=presentationSize(rect,devicePixelRatio,worldW,preferences.lightRender);
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;view=null;resetFrameTiming();}
 // null = not attempted for this seat; false = use the direct fallback.
 if(gridLayer!==null){queueArenaFrame();return;}
 const layer=canvasContext();gridLayer=layer?.c??false;
 if(layer)drawArena(layer.g,worldW,worldH,session?.arena);
 foodLayer=canvasContext()??false;foodAt=null;foodDeferred=Boolean(foodLayer&&snapshot);queueArenaFrame();
}
// Entry, resize, orientation and scroll already measure the canvas.
// A missing or restricted observer must not stop loading the game.
if(typeof globalThis.ResizeObserver==='function'){
 try{new globalThis.ResizeObserver(syncViewport).observe(canvas);}catch{/* Window events still apply. */}
}
addEventListener('resize',syncViewport);
function revealCompactArenaTop(){
 if(typeof globalThis.scrollTo!=='function'||!session||
    !matchMedia('(pointer:coarse)').matches||innerWidth>1024||
    (innerHeight>700&&(!portrait.matches||innerWidth>500)))return;
 // Lobby scroll and orientation anchoring can otherwise leave the top
 // HUD under a system inset even though the game itself has safe padding.
 globalThis.scrollTo({top:0,behavior:'instant'});
}
watchMediaQuery(portrait,()=>{revealCompactArenaTop();syncViewport();});
const deviceOrientation=globalThis.screen?.orientation;
const viewOrientationKey=()=>[arenaOrientation.matches,deviceOrientation?.angle??globalThis.orientation].join(':');
let lastViewOrientation=viewOrientationKey();
function handleArenaOrientation(){
 const next=viewOrientationKey();
 if(next===lastViewOrientation)return;
 lastViewOrientation=next;cancelRotationTouches();
}
watchMediaQuery(arenaOrientation,handleArenaOrientation);
// A half-turn can keep the same CSS dimensions and portrait media state.
if(typeof deviceOrientation?.addEventListener==='function')deviceOrientation.addEventListener('change',handleArenaOrientation);
else addEventListener('orientationchange',handleArenaOrientation);
addEventListener('scroll',syncViewport,{passive:true});
function sameFoodLayer(previous,food,tints){
 if(!previous||previous.food.length!==food.length||(previous.tints===null)!==(tints===null))return false;
 for(let i=0;i<food.length;i++){
  const a=previous.food[i],b=food[i];
  if(a[0]!==b[0]||a[1]!==b[1]||(tints&&previous.tints[i]!==tints[i]))return false;
 }
 return true;
}
function setFrame(obj,restored=false,onAccepted){
 const now=performance.now(),player=obj.players.find(p=>p.id===session?.id);
 if(!acceptPortalFrame(obj,player,restored,now))return false;
 onAccepted?.(restored,obj);
 const previous=snapshot;
 snapshot=obj;latestAt=now;
 const marker=obj.round?obj.round.number+':'+obj.round.phase:'sandbox';
 const phaseChanged=impactRound!==marker;
 if(phaseChanged||restored){foodBursts.length=0;impacts.length=0;trainingAckBoundary=latestAt;}
 if(snapshot?.round?.phase==='active'||!snapshot?.round){
   foodBursts.push(...collectFoodBursts(priorAlive,obj.players,latestAt,phaseChanged||restored,session?.id));
   if(foodBursts.length>6)foodBursts.splice(0,foodBursts.length-6);
 }
 const transition=collectImpacts(priorAlive,obj.players,latestAt,phaseChanged||restored,obj.world);
 priorAlive=transition.next;impactRound=marker;
 impacts.push(...transition.impacts);if(impacts.length>8)impacts.splice(0,impacts.length-8);
 paintTrainingLesson(obj,player);paintWideChallenge(obj,player);
 paintTrainingPowers(obj,player);
 let a=null;
 if(Number.isSafeInteger(player?.ack)&&player.ack>lastAck){
   const t=inputSent.get(player.ack);lastAck=player.ack;
   queue?.acknowledge(lastAck);
   if(t!==undefined&&gameInputPageActive()){
     const ms=latestAt-t;
     if(ms>=0&&ms<5000){
       responseMs=responseMs===null?ms:.72*responseMs+.28*ms;
       a={ms,sentAt:t};
       if(preferences.frameDetail&&session?.training===true&&obj.round?.phase==='active'&&
        player.alive&&!restored&&online&&!document.hidden&&!quickPageParked&&t>=trainingAckBoundary)
         trainingAckMeter?.observe(ms);
     }
     if((displayedAt===0||latestAt-displayedAt>300)&&responseMs!==null){
       $('response').textContent='~'+Math.round(responseMs)+' мс · отклик игры';
       displayedAt=latestAt;
     }
   }
   for(const k of inputSent.keys())if(k<=lastAck)inputSent.delete(k);
 }
 const prior=frames[frames.length-1];
 // The server clock is the fixed tick, not packet arrival spacing.
 // Resynchronise on reconnect or a network stall instead of animating old data.
 const expected=prior?prior.at+(obj.tick-prior.tick)*40:latestAt;
 const at=prior&&obj.tick>prior.tick&&Math.abs(latestAt-expected)<110
  ? Math.max(prior.at+1,expected+(latestAt-expected)*.09):latestAt;
 if(prior&&(obj.tick<=prior.tick||Math.abs(latestAt-expected)>=110)){
  frames.length=0;peerTimeline.reset();
 }
 peerTimeline.observe(latestAt,obj.tick);
 frames.push({at,tick:obj.tick,players:new Map(obj.players.map(p=>[p.id,p]))});
 if(frames.length>8)frames.shift();
 const active=arenaMotionPhase(obj);
 if(markFoodLayerForPaint(obj,active)||active||phaseChanged||restored||idlePlayersChanged(previous,obj))queueArenaFrame();
 return a;
}
function arenaMotionPhase(frame,connected=true){
 if(!frame||!connected)return false;
 const phase=frame.round?.phase;
 // Countdown shows the spawned snakes; gameplay and the free arena keep
 // their existing continuous draw cadence.
 return !frame.round||phase==='countdown'||phase==='active';
}
function idlePlayersChanged(previous,current){
 const before=previous?.players,after=current.players;
 if(!before||before.length!==after.length)return true;
 return after.some((p,i)=>{
  const prior=before[i];
  return prior.id!==p.id||prior.alive!==p.alive||
    (p.alive&&(prior.x!==p.x||prior.y!==p.y||prior.heading!==p.heading||
     prior.color!==p.color||prior.shield!==p.shield||prior.nick!==p.nick||prior.bodySerial!==p.bodySerial));
 });
}
function snapshotFoodTints(obj){
 return wideTraining(session)&&Array.isArray(obj.foodTints)&&obj.foodTints.length===obj.food.length?obj.foodTints:null;
}
function markFoodLayerForPaint(obj,active){
 if(!foodLayer)return foodLayer===false&&!sameFoodLayer(foodAt,obj.food,snapshotFoodTints(obj));
 // Several snapshots can arrive before one visible frame. Only paint
 // the newest one; an idle arena still wakes for a real food change.
 if(!foodDeferred&&(active||document.hidden||quickPageParked||
   !sameFoodLayer(foodAt,obj.food,snapshotFoodTints(obj))))foodDeferred=true;
 return foodDeferred;
}
function syncFoodLayer(obj){
 foodDeferred=false;
 const foodTints=snapshotFoodTints(obj);
 // Accepted snapshots own their food arrays; compare the drawn values
 // rather than allocating coordinate strings on every incoming snapshot.
 if(!sameFoodLayer(foodAt,obj.food,foodTints)){
  drawFood(foodLayer.g,obj.food,worldW,worldH,foodTints);foodAt={food:obj.food,tints:foodTints};
 }
}
let frameTimingContext=null;
function resetFrameTiming(){
 frameTimingContext=null;
 trainingAckBoundary=performance.now();
 frameTimingMeter?.reset();
 if(frameDetail){frameDetail.hidden=true;frameDetail.textContent='';if(frameDetail.dataset)delete frameDetail.dataset.timingWindows;}
}
function paintFrameTiming(now,own){
 if(!frameDetail||!frameTimingMeter)return;
 const active=preferences.frameDetail&&session?.training===true&&online&&!document.hidden&&
  !deviceControlsUnavailable()&&snapshot?.round?.phase==='active'&&own?.alive===true;
 if(!active||!viewport){if(!frameDetail.hidden)resetFrameTiming();return;}
 const width=Math.round(viewport.width),height=Math.round(viewport.height),
  density=Math.round((devicePixelRatio||1)*100)/100,compactPortrait=portrait.matches;
 const orientation=arenaOrientation.matches?'portrait':'landscape',minimap=preferences.minimap;
 const arena=snapshot.arena??session.arena,world=snapshot.world,round=snapshot.round.number;
 const wide=wideTraining(session),challenge=wide&&wideChallengeEnabled;
 if(!sameFrameTimingContext(frameTimingContext,width,height,canvas,density,quietEffects,preferences.lightRender,compactPortrait,orientation,minimap)||
    frameTimingContext.round!==round||frameTimingContext.arena!==arena||frameTimingContext.worldW!==world?.width||
    frameTimingContext.worldH!==world?.height||frameTimingContext.wide!==wide||frameTimingContext.challenge!==challenge){
  // CSS size, effective device settings and the clamped canvas buffer
  // can change independently. Do not mix contexts in the same 3s window.
  frameTimingMeter.reset();
  frameTimingContext={width,height,bufferW:canvas.width,bufferH:canvas.height,density,
   quiet:quietEffects,light:preferences.lightRender,compactPortrait,orientation,minimap,round,arena,worldW:world?.width,worldH:world?.height,wide,challenge};
  if(frameDetail.dataset)delete frameDetail.dataset.timingWindows;
  if(frameDetail.textContent!=='Замер кадров…')frameDetail.textContent='Замер кадров…';
 }
 if(frameDetail.hidden)frameDetail.hidden=false;
 const sample=frameTimingMeter.sample(now);
 if(sample===undefined)return;
 if(sample&&typeof sample==='object'){
  if(Number.isFinite(sample.pauseMs)&&sample.pauseMs>500){
   framePauseCount++;framePauseMax=Math.max(framePauseMax,sample.pauseMs);updateLocalFrameReport();
  }else{
   const scene=trainingFrameSetting(snapshot,session,wide,challenge);
   const report=makeLocalFrameReport(sample,viewport,canvas,density,preferences.lightRender,quietEffects,scene,frameTimingContext);
   if(report){
    lastFrameWindow=report;
    // The meter produces one sample per disjoint, completed window.
    const key=JSON.stringify(frameTimingContext);
    const recent=scene?appendFrameWindow(recentFrameWindows,recentFrameWindowKey,key,sample):null;
    recentFrameWindows=recent??[];recentFrameWindowKey=recent?key:'';
    if(frameDetail.dataset)frameDetail.dataset.timingWindows=String(recentFrameWindows.length);
    updateLocalFrameReport();
   }
  }
 }
 const p95=typeof sample==='number'?sample:sample?.p95;
 const pauseMs=sample?.pauseMs;
 // Keep the foreground stall visible while a clean measurement window fills.
 // A pause is not a low refresh rate, and is never attributed to the network.
 const text=Number.isFinite(pauseMs)&&pauseMs>500?'Пауза кадров: '+pauseMs+' мс':
  Number.isFinite(p95)?'95% интервалов ≤ '+p95+' мс':'Замер кадров…';
 if(frameDetail.textContent!==text)frameDetail.textContent=text;
}
function resetFps(){
 resetFrameTiming();
 frameMeter?.reset();
 $('fps').textContent='FPS …';
}
function updateFps(now){
 const rate=frameMeter?.sample(now);
 if(rate!==undefined)$('fps').textContent=rate===null?'FPS …':rate+' FPS';
}

let retryTimer, keys=new Set(), retryCount=0,recoveringAt=null,paintedRound='',roundUiKey='';
const boostKeys=new Set();
let boostPointer=null,steeringSource=null;
let trackedPointerType=null,boostPointerType=null;
let controlEpoch=0;
let rotationEpoch=0;
const positionalControl=source=>source==='touch'||source==='pen';
const controlContext=new WeakMap();
const gameInputPageActive=()=>!document.hidden&&!quickPageParked&&!deviceControlsUnavailable();
function syncBoostInput(authored=false){setBoost(boostKeys.size>0||boostPointer!==null,authored);}
function clearGameInput(){
 controlEpoch++;
 lesson?.interrupt();
 const arenaPointer=trackedPointer,pressedPointer=boostPointer;
 hideTouchAim();
 // Clear unsent intent from the local comparison heading too. Otherwise
 // the first fresh turn in that direction is incorrectly treated as a no-op.
 // A forced boost release also must not carry a retired heading.
 if(boosting||steeringSource!==null)angle=queue?.lastAim()??authoritativeAim(snapshot?.players.find(p=>p.id===session?.id),0);
 keys.clear();boostKeys.clear();steeringSource=null;trackedPointer=null;boostPointer=null;setBoost(false);
 for(const [element,id] of [[canvas,arenaPointer],[boostControl,pressedPointer]]){
  try{if(id!==null&&element.hasPointerCapture?.(id))element.releasePointerCapture(id);}catch{/* Already cancelled. */}
 }
}
const roundPlaying=()=>!session||session.mode!=='timed'||
  snapshot?.round?.phase==='active'&&snapshot.round.lobby?.queued?.includes(session.id)!==true;
const endlessAttemptScores=new WeakMap();
function endlessAttemptFrame(frame,seat,own){
 return frame?.rules==='v2'&&!frame.round&&seat?.mode==='sandbox'&&!seat.quick&&!seat.training&&own?.id===seat.id&&
   own.spawnPending!==true&&(own.alive===true||own.defeat==='wall'||own.defeat==='snake')&&
   Number.isSafeInteger(own.score)&&own.score>=0;
}
function observeEndlessBest(frame,seat,own){
 if(!endlessAttemptFrame(frame,seat,own))return;
 const before=endlessAttemptScores.get(seat);
 if(before===undefined||own.score>before)endlessAttemptScores.set(seat,own.score);
}
function endlessDefeatStats(frame,seat,own){
 if(!endlessAttemptFrame(frame,seat,own)||own.alive!==false)return null;
 const kills=Number.isSafeInteger(own.kills)&&own.kills>=0?own.kills:0;
 const best=Math.max(own.score,endlessAttemptScores.get(seat)??0);
 return [own.score,kills,best];
}
let spectatorFinalFocus=null;
function overlay(msg='',allow=false,launch='',ranking=[],context='',rewardNote='',rewardProfile=false,settling=false,guestOffer=false,spectator=null,replay='',endlessRecap=null){
 if(!spectator)paintSpectatorScore();
 const hasResult=Boolean(msg&&ranking.length);
 if(!hasResult)shownFinal=null;
 const mine=hasResult?ranking.find(player=>player.id===session?.id):null;
 const v2=snapshot?.rules==='v2',resultUnit=v2?' оч.':' ед.';
 const personalScore=ownFinalScore(mine,ranking,v2);
 const jumpToRow=Boolean(personalScore&&ranking.length>=5);
 const resultTone=!mine||!Number.isSafeInteger(mine.rank)||mine.rank<1?'':ranking.length===1?'solo':
  mine.rank!==1?'place':ranking.some(player=>player.id!==mine.id&&player.rank===1)?'tie':'win';
 const resultContext=hasResult?context:'',resultRewardNote=hasResult?rewardNote:'';
 const resultReplay=hasResult?replay:'';
 const showRewardProfile=hasResult&&rewardProfile===true;
 const showGuestOffer=hasResult&&!showRewardProfile&&guestOffer===true;
 const showSettlingHelp=Boolean(msg&&!hasResult&&settling===true);
 const round=snapshot?.round;
 if(spectatorFinalFocus&&(spectatorFinalFocus.seat!==session||
    spectatorFinalFocus.number!==round?.number||(!showSettlingHelp&&!hasResult)))
  spectatorFinalFocus=null;
 const watchPending=spectator?.pending===true;
 const watched=typeof spectator?.nick==='string'&&spectator.nick?(watchPending?'Последняя камера: ':'Смотришь: ')+spectator.nick:'';
 const canSwitch=spectator?.canSwitch===true;
 const recap=!hasResult&&msg&&allow?endlessRecap:null;
 const key=JSON.stringify([msg,allow,launch,ranking,session?.id,v2,personalScore,resultTone,resultContext,resultRewardNote,resultReplay,showRewardProfile,showSettlingHelp,showGuestOffer,Boolean(spectator),watched,canSwitch,watchPending,recap]);
 if(roundUiKey===key)return;
 roundUiKey=key;
 const layer=$('overlay');
 layer.classList.toggle('has-results',ranking.length>0);$('overlay-text').textContent=msg;
 if(resultTone)layer.dataset.resultTone=resultTone;
 else if(layer.dataset.resultTone!==undefined)delete layer.dataset.resultTone;
 $('overlay').classList.toggle('is-spectating',Boolean(spectator));
 const switcher=$('spectator-switch'),focused=document.activeElement;
 let moveSpectatorFocus=false;
 if(switcher)switcher.hidden=!canSwitch;
 for(const id of ['spectator-prev','spectator-next']){
  const button=$(id);
  if(!button)continue;
  const visible=canSwitch&&(id!=='spectator-prev'||typeof motion.previousSpectator==='function');
  button.hidden=!visible;
  button.setAttribute?.('aria-disabled',String(watchPending||!visible));
  if(!visible&&focused===button)moveSpectatorFocus=true;
 }
 const spectatorNote=$('spectator-watch');
 if(spectatorNote){spectatorNote.hidden=!watched;if(spectatorNote.textContent!==watched)spectatorNote.textContent=watched;}
 const start=$('round-start'),respawn=$('respawn');
 $('overlay').hidden=!msg;respawn.hidden=!allow;start.hidden=!launch;if(launch)start.textContent=launch;
 if(!launch)setRoomActionCue('round-start');
 if(!allow)setRoomActionCue('respawn');
 if((focused===start&&!launch)||(focused===respawn&&!allow))focusArena();
 const list=$('round-results'),newResults=list.hidden&&hasResult;
 list.hidden=$('result-eyebrow').hidden=!ranking.length;
 const personal=$('result-personal'),personalLabel=$('result-own-score'),ownRowButton=$('result-own-row');
 if(personal)personal.hidden=!personalScore;
 if(personalLabel&&personalLabel.textContent!==personalScore)personalLabel.textContent=personalScore;
 if(ownRowButton)ownRowButton.hidden=!jumpToRow;
 if((focused===list&&list.hidden)||(focused&&focused===ownRowButton&&!jumpToRow))focusArena();
 setResultNotes(resultContext,resultRewardNote,showRewardProfile,showGuestOffer);
 const replayNote=$('result-replay');
 if(replayNote){replayNote.hidden=!resultReplay;if(replayNote.textContent!==resultReplay)replayNote.textContent=resultReplay;}
 const settlingHelp=$('settling-help');if(settlingHelp)settlingHelp.hidden=!showSettlingHelp;
 const recapNode=$('endless-recap');
 if(recapNode){
  recapNode.hidden=!recap;
  if(recap){
   const values=[$('endless-recap-score'),$('endless-recap-kills'),$('endless-recap-best')];
   for(let i=0;i<values.length;i++)if(values[i])values[i].textContent=String(recap[i]);
  }
 }
 // Change the action buttons on reconnect without removing readable results.
 const resultsKey=JSON.stringify([session?.id,v2,ranking]);
 if(list.dataset.results!==resultsKey){
  if(focused&&list.contains?.(focused)){
   if(list.hidden)focusArena();
   else list.focus?.({preventScroll:true});
  }
  list.dataset.results=resultsKey;
  list.replaceChildren(...ranking.map(p=>{const el=document.createElement('li');const rank=document.createElement('span'),nick=document.createElement('span'),score=document.createElement('strong');rank.className='rank';rank.textContent='№'+p.rank;nick.textContent=p.nick+(p.bot?' [бот]':'')+(p.id===session?.id?' (ты)':'')+(p.disconnectReason==='disconnect_timeout'?' · нет связи':'');score.textContent=p.score+resultUnit+(v2?gameplayKills(p):'');if(p.id===session?.id){el.className='result-own';el.tabIndex=-1;}el.append(rank,nick,score);return el;}));
 }
 if(newResults)list.scrollTop=0;
 const finishCameraFocus=hasResult&&spectatorFinalFocus&&focused===$('board');
 if(hasResult)spectatorFinalFocus=null;
 if(moveSpectatorFocus||finishCameraFocus){
  // Keep the focus handoff through an intermediate save, but never
  // take focus back from another control or another room/round.
  if(hasResult&&typeof list.focus==='function')list.focus({preventScroll:true});
  else{
   if(showSettlingHelp&&session&&Number.isSafeInteger(round?.number))
    spectatorFinalFocus={seat:session,number:round.number};
   focusArena();
  }
 }
}
function ownFinalScore(player,ranking,v2){
 if(ranking.length<2||!Number.isSafeInteger(player?.score)||player.score<0)return '';
 return 'Твой счёт: '+player.score+(v2?' оч.':' ед.');
}
function syncClockSemantics(clock,label=''){
 // Waiting, saving and results are labels, not countdown timers.
 if(!label){
  for(const name of ['role','aria-live','aria-label'])
   if(clock.getAttribute?.(name)!=null)clock.removeAttribute?.(name);
  return;
 }
 for(const [name,value] of [['role','timer'],['aria-live','off'],['aria-label',label]])
  if(clock.getAttribute?.(name)!==value)clock.setAttribute?.(name,value);
}
function setResultNotes(context='',rewardNote='',rewardProfile=false,guestOffer=false){
 const details=$('result-context'),reward=$('result-reward-note');
 if(details){details.hidden=!context;details.textContent=context;}
 if(reward){reward.hidden=!rewardNote;reward.textContent=rewardNote;
  reward.setAttribute?.('data-result-profile',rewardProfile?'1':'0');
  reward.setAttribute?.('data-result-guest',guestOffer?'1':'0');
 }
}
let gameStatusText='',awaitingNetworkSnapshot=false,pendingFeedBaseline=null;
const feedPhaseRank=Object.freeze({waiting:0,countdown:1,active:2,settling:3,finished:4});
function playableFeedBaseline(frame){
 if(!Number.isSafeInteger(frame?.tick)||frame.tick<0)return null;
 const round=frame.round;
 if(round==null)return {tick:frame.tick,round:null};
 if(!Number.isSafeInteger(round.number)||round.number<0||!Object.prototype.hasOwnProperty.call(feedPhaseRank,round.phase))return null;
 return {tick:frame.tick,round:round.number,phase:round.phase};
}
function feedFrameAdvances(baseline,frame){
 if(!baseline)return true;
 if(!Number.isSafeInteger(frame?.tick)||frame.tick<baseline.tick)return false;
 const round=frame.round;
 if(baseline.round===null)return round==null&&frame.tick>baseline.tick;
 if(!Number.isSafeInteger(round?.number)||round.number<baseline.round||
    !Object.prototype.hasOwnProperty.call(feedPhaseRank,round.phase))return false;
 if(round.number>baseline.round)return true;
 const phase=feedPhaseRank[round.phase],previous=feedPhaseRank[baseline.phase];
 return phase>previous||(phase===previous&&frame.tick>baseline.tick);
}
const deviceControlsUnavailable=()=>awaitingNetworkSnapshot||navigator.onLine===false;
function paintNetworkStatus(){
 const next=navigator.onLine===false?'Устройство без интернета':
   awaitingNetworkSnapshot&&gameStatusText==='В сети'?'Проверяю связь…':gameStatusText;
 const label=$('status');
 if(label.textContent!==next)label.textContent=next;
}
function state(txt){gameStatusText=txt;paintNetworkStatus();}
function noteBrowserOffline(){
 awaitingNetworkSnapshot=true;
 pendingFeedBaseline??=arenaMotionPhase(snapshot)?playableFeedBaseline(snapshot):null;
 resetLinkQuality();resetGameResponse();paintNetworkStatus();
}
function markBrowserSnapshot(frame){
 // Updating a frozen offline view cannot establish that input is back.
 // If an advancing playable frame did arrive offline, require one after it.
 if(!awaitingNetworkSnapshot)return;
 if(navigator.onLine===false){
  if(pendingFeedBaseline)pendingFeedBaseline=arenaMotionPhase(frame)?playableFeedBaseline(frame):null;
  return;
 }
 awaitingNetworkSnapshot=false;pendingFeedBaseline=null;
 paintNetworkStatus();
}
function paintLinkInterruption(r=null){
 const note=$('round-link-note');
 const running=r?.phase==='countdown'||r?.phase==='active';
 const preserving=r?.phase==='settling';
 const explanation=running?'Раунд продолжается без паузы. Время снова появится после подключения.':
   preserving?'Обрыв связи не отменяет сохранение результата.':'';
 if(note){
  if(note.textContent!==explanation)note.textContent=explanation;
  note.hidden=!explanation;
 }
 // The overlay is hidden during live play. Paint the visible round bar
 // as well, even when no new frame can trigger the ordinary HUD pass.
 if(running&&$('round-bar')&&$('round-clock'))paintRoundClock(r);
}
function retainShownFinal(message,retrying=true){
 const r=snapshot?.round,shown=shownFinal;
 // Mutable snapshots can be accepted before HUD drawing. Preserve only the
 // exact final that was already painted for this seat and round.
 if(!shown||shown.seat!==session||r?.phase!=='finished'||r.number!==shown.number||
    $('round-results').hidden||$('overlay').hidden)return false;
 overlay(shown.title,false,'',shown.ranking,shown.context,shown.note,shown.rewardProfile===true,false,shown.guestOffer===true,
  null,retrying?(shown.replay?'Новый матч станет доступен после восстановления связи.':''):
   'Нажми «Выйти», чтобы вернуться в меню и выбрать новый матч.');
 state(message);
 return true;
}
function sendControl(authoredTurn=false,authoredBoost=false,releaseBoost=false){
 const active=gameInputPageActive();
 if(!online||!queue||!roundPlaying()||(!active&&(!releaseBoost||navigator.onLine===false)))return;
 const payload={seq:++seq,angle,boost:boosting};
 controlContext.set(payload,{epoch:controlEpoch,release:releaseBoost&&!boosting,
  rotation:positionalControl(steeringSource)?rotationEpoch:null});
 if(authoredTurn&&active)lesson?.markTurn({seq:payload.seq,angle:payload.angle});
 if(authoredBoost&&active)lesson?.markBoost?.({seq:payload.seq,boost:payload.boost});
 queue.offer(payload);
}
function setBoost(flag,authored=false){if(flag&&(!online||!roundPlaying()||!gameInputPageActive()))return;if(boosting===flag)return;boosting=flag;$('boost').setAttribute('aria-pressed',String(flag));sendControl(false,authored,!flag);}
function setAngle(next){if(!Number.isFinite(next)||Math.abs(Math.atan2(Math.sin(next-angle),Math.cos(next-angle)))<.014)return;angle=next;sendControl(true);}
// Only these short requests combine a deadline with explicit
// cancellation. Avoid requiring AbortSignal.any for gameplay.
function scopedRequestAbort(ms,parent){
 const controller=new AbortController();
 const abort=()=>controller.abort();
 const timer=setTimeout(abort,ms);
 if(parent?.aborted)abort();
 else parent?.addEventListener('abort',abort,{once:true});
 return {signal:controller.signal,abort,clear(){
  clearTimeout(timer);
  parent?.removeEventListener('abort',abort);
 }};
}
function queueFor(s){
 const flights=new Map();
 let lastAim=null,lastBoost=false;
 const controlQueue=makeControlQueue({send:async payload=>{
  if(session!==s||!online||!roundPlaying())return true;
  const meta=controlContext.get(payload),release=meta?.release&&!boosting&&navigator.onLine!==false;
  // A queued turn can otherwise escape after backgrounding or after
  // a focus reset. Only the safety release may cross that boundary.
  if(!release&&(meta?.epoch!==controlEpoch||!gameInputPageActive()))return true;
  if(meta?.rotation!=null&&meta.rotation!==rotationEpoch){
   if(payload.boost===lastBoost)return true;
   // The boost edge itself may still be intentional (keyboard/mouse).
   // Send it without the obsolete touch-space heading.
   const own=snapshot?.players.find(p=>p.id===s.id);
   payload={...payload,angle:lastAim??authoritativeAim(own,0)};
  }
  lastAim=payload.angle;lastBoost=payload.boost;
  if(gameInputPageActive()&&!inputSent.has(payload.seq))inputSent.set(payload.seq,performance.now());
  while(inputSent.size>64)inputSent.delete(inputSent.keys().next().value);
  const flight={abort:scopedRequestAbort(1600),confirmed:false,timer:null};
  flights.set(payload.seq,flight);
  try{
   const r=await fetch(endpoint(s,'input'),{method:'POST',headers:{...auth(s),'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:flight.abort.signal});
   return r.ok||flight.confirmed;
  }catch{return flight.confirmed;}
  finally{flight.abort.clear();clearTimeout(flight.timer);flights.delete(payload.seq);}
 }});
 return {
  offer:controlQueue.offer,
  lastAim:()=>lastAim,
  acknowledge(through){
   // The live frame says the server has already applied this sequence
   // (or a newer one). A missing HTTP reply must not keep all slots busy.
   // Keep a short grace period for normal, nearly simultaneous replies.
   for(const [sent,flight] of flights){
    if(sent>through||flight.confirmed)continue;
    flight.confirmed=true;
    flight.timer=setTimeout(()=>flight.abort.abort(),100);
   }
  },
  stop(){
   controlQueue.stop();
   for(const flight of flights.values()){
    clearTimeout(flight.timer);flight.abort.abort();
   }
   flights.clear();
  }
 };
}
function endpoint(s,path){return '/room/'+s.room+'/'+path}
function auth(s){return {Authorization:'Bearer '+s.token,...(s.wideTraining?wideHeader:{})}}
const terminalMessages={
  access:'Истёк доступ к закрытому тесту. Введи код ещё раз.',
  session:'Игровая сессия истекла. Создай комнату или начни новый поиск.',
  room:'Комната уже закрылась. Создай новую или попроси друга прислать свежий код.'
};
let lobbyMessageRevision=0;
function lobbyMessage(msg='',needsAccess=false,needsRefresh=false,atDirectory=false,canRetryResume=false){
  lobbyMessageRevision++;
  $('lobby-status').textContent=msg;
  for(const id of ['lobby-find-active-room','lobby-browse-existing-rooms','lobby-capacity-classic','lobby-capacity-hint']){const node=$(id);if(node)node.hidden=true;}
  const nearList=$('room-directory-admission');
  if(nearList){
    nearList.hidden=!atDirectory||!msg;
    nearList.textContent=atDirectory?msg:'';
  }
  $('lobby-access').hidden=!needsAccess;
  const resume=$('lobby-resume-retry');if(resume)resume.hidden=!canRetryResume;
  const refresh=$('lobby-refresh-client'),directoryRefresh=$('room-directory-refresh-client');
  if(directoryRefresh){directoryRefresh.hidden=!needsRefresh||!atDirectory;directoryRefresh.disabled=false;}
  if(refresh){refresh.hidden=!needsRefresh||(atDirectory&&Boolean(directoryRefresh));refresh.disabled=false;}
}
$('lobby-access').onclick=()=>location.reload();
function reloadFromLobby(e){
 const button=e.currentTarget;
 if(session||joiningRoom||button.hidden||button.disabled)return;
 button.disabled=true;
 location.reload();
}
for(const id of ['lobby-refresh-client','room-directory-refresh-client'])$(id)?.addEventListener('click',reloadFromLobby);
function returnToLobby(msg='',needsAccess=false){
  parkArenaFrames();
  resetRoomActions();
  resetInviteFallback();paintQueuedRoundNotice();paintWaitingRoster();paintStartRosterNote(null);paintLinkInterruption();paintGameplayFeed(null,0);parkedScoreCue=null;
  resetTrainingLesson();resetWideChallenge();paintTrainingPowers();if(snapshot?.rules==='v2')paintGameplayPowers();resetPortalTracking();hidePracticeBest();practiceBestShown=null;
  worldW=1024;worldH=704;
  resetAudioFrame();resetLinkQuality();
  const wasFocused=document.activeElement===document.body||$('game').contains(document.activeElement);
  closeLeaveConfirmation();
  resetQuickWait();
  setResultNotes();shownFinal=null;announcedFinal=null;announcedDeadline=null;paintRoundDeadline(null,false);
  if(!needsAccess)forgetRoom();
  // Keep the captured pointer ID until clearGameInput releases the DOM capture.
  pendingFeedBaseline=null;controller?.abort();clearTimeout(retryTimer);session=null;controller=null;snapshot=null;pose=null;view=null;frames.length=0;peerTimeline.reset();priorAlive.clear();impacts.length=0;foodBursts.length=0;impactRound='';paintedRound='';roundUiKey='';$('round-bar').hidden=true;resetFps();lastAck=0;resetGameResponse();online=false;retryCount=0;recoveringAt=null;queue?.stop();queue=null;
  clearGameInput();$('game').hidden=true;$('lobby').hidden=false;showLocalFrameReport();lobbyMessage(msg,needsAccess);
 paintTrainingLobbyRecord();
  if(wasFocused){
    const directory=$('room-directory'),summary=directory?.querySelector('summary');
    const fromDirectory=Boolean(lobbyTrigger?.dataset?.roomCode||lobbyTrigger===summary&&summary);
    const usableTrigger=lobbyTrigger&&lobbyTrigger.isConnected!==false&&!lobbyTrigger.hidden&&
      !lobbyTrigger.disabled&&!lobbyTrigger.closest?.('[hidden]');
    const returnTarget=fromDirectory&&(!usableTrigger||!directory?.open)?summary:usableTrigger?lobbyTrigger:null;
    const target=needsAccess?$('lobby-access'):returnTarget??($('solo').hidden?$('submit'):$('solo'));
    target.focus({preventScroll:needsAccess||!fromDirectory&&target!==measuredTraining});
  }
  lobbyTrigger=null;
  if(!needsAccess)requestRoomDirectoryRefresh?.();
}
const locatorKey='snake.resume.v1';
function rememberRoom(p){
  const locator=JSON.stringify({room:p.room,id:p.id});
  try{
    sessionStorage.setItem(locatorKey,locator);
    return sessionStorage.getItem(locatorKey)===locator;
  }catch{return false;}
}
function paintSeatStorageHint(saved){
  const hint=$('seat-storage-warning');
  if(hint&&hint.hidden!==saved)hint.hidden=saved;
}
function forgetRoom(){try{sessionStorage.removeItem(locatorKey);}catch{}}
function recoverLocator(){
  try{
    const p=JSON.parse(sessionStorage.getItem(locatorKey));
    return p&&/^[A-HJ-NP-Z2-9]{6}$/.test(p.room)&&/^[A-Za-z0-9_-]{12}$/.test(p.id)?p:null;
  }catch{return null;}
}
function beginSession(p,trainingLesson=null,withWideChallenge=false){
  cancelSoundTest();resetLocalFrameReport();minimapAnchor=0;resetRoomActions();
  resetInviteFallback();paintQueuedRoundNotice();paintWaitingRoster();paintStartRosterNote(null);paintLinkInterruption();paintGameplayFeed(null,0);parkedScoreCue=null;
  resetTrainingLesson();paintTrainingPowers();if(snapshot?.rules==='v2')paintGameplayPowers();resetPortalTracking();hidePracticeBest();practiceBestShown=null;
  const wide=wideTraining(p);
  resetWideChallenge(wide&&p.quick!==true&&withWideChallenge);
  worldW=wide?1536:1024;worldH=wide?1056:704;
  view=null;
  if(p.training===true&&p.quick!==true&&trainingLesson){lesson=trainingLesson;lesson.start();}
  resetQuickWait();
  pendingFeedBaseline=null;resetFps();paintSeatStorageHint(rememberRoom(p));session=p;gridLayer=null;seq=p.seq;angle=0;snapshot=null;pose=null;retryCount=0;recoveringAt=null;queue=queueFor(p);$('room-caption').textContent=wide?'Большая арена':p.quick?'Быстрый матч · 1 на 1':'Комната';
  $('room-code').textContent=p.quick||wide?'':p.room;$('share').hidden=Boolean(p.quick||wide);
  const visibility=$('sandbox-directory-status');
  if(visibility){
   const text=p.mode==='sandbox'&&!p.quick&&!p.training&&!wide?
    p.roomAccess==='code'?'Скрыта · вход по коду':p.roomAccess==='open'?'В списке комнат':
    p.roomAccess==='password'?'В списке · нужен пароль':'':'';
   visibility.textContent=text;visibility.hidden=!text;
  }
  const nativeShare=$('native-share');
  if(nativeShare)nativeShare.hidden=Boolean(p.quick||wide)||typeof navigator.share!=='function';
  const name=$('room-display-name');
  if(name){name.textContent=typeof p.roomName==='string'?p.roomName:'';name.hidden=!name.textContent;}
  const quickTag=$('quick-tag');
  quickTag.hidden=!p.quick;
  if(quickTag.textContent!=='Без рейтинга и наград')quickTag.textContent='Без рейтинга и наград';
  delete quickTag.dataset.botOpponent;
  $('leave').textContent=p.quick?'Отменить поиск':'Выйти';
  const arenaName=knownArenaName(p.arena),handling=$('arena-handling');
  if(handling){
   handling.hidden=!arenaName;
   handling.textContent=p.arena==='ice'?'Лёд: повороты скользят, начинай манёвр чуть раньше.':
    arenaName?'Ночной биом: змейка точнее откликается на повороты.':'';
  }
  $('arena-name').textContent=arenaName||'Ночной биом';$('game').dataset.arena=p.arena??'night';$('training-tag').hidden=!p.training;$('lobby').hidden=true;$('game').hidden=false;revealCompactArenaTop();syncViewport();
  $('boost').disabled=true;state('Подключение…');overlay('Подключение…');focusArena();connect(p);
}
async function recoverAfterReload(manual=false){
  const target=recoverLocator();
  if(!target||joiningRoom||session)return;
  if(ambiguousInvite||(params.has('room')&&String(params.get('room')).trim().toUpperCase()!==target.room))return;
  const retry=$('lobby-resume-retry'),focusedRetry=manual&&document.activeElement===retry;
  const retryMessage=()=>lobbyMessage('Не удалось вернуть связь с прежней комнатой.',false,false,false,true);
  joiningRoom=true;$('submit').disabled=$('quick').disabled=$('solo').disabled=true;
  if(manual)retry?.setAttribute('aria-disabled','true');
  lobbyMessage('Возвращаю в прежнюю комнату…',false,false,false,manual);
  try{
    const signal=requestTimeoutSignal(6000);
    const attempt=async()=>{
      const res=await fetch(endpoint(target,'resume'),{method:'POST',
        headers:{'Content-Type':'application/json','X-Snake-Resume-Mode':'automatic',...(wideEntry?wideHeader:{})},
        body:JSON.stringify({id:target.id}),signal,redirect:'error'});
      return [res,await res.json()];
    };
    let [res,p]=await attempt();
    if(res.status===409&&p.error==='resume_in_use'){
      // An actual reload can overlap briefly with the old stream closing.
      // One bounded retry is safe: the server still guards the live seat.
      await new Promise(resolve=>setTimeout(resolve,300));
      [res,p]=await attempt();
      if(res.status===409&&p.error==='resume_in_use'){
        lobbyMessage('Этот матч уже открыт в другой вкладке. Продолжи игру там.');return;
      }
    }
    if(res.status===401&&p.error==='staging_access_required'){lobbyMessage(terminalMessages.access,true);return;}
    if(!res.ok){
      if([401,404].includes(res.status)){
        forgetRoom();lobbyMessage('Прежняя комната недоступна. Начни новый матч.');
      }else retryMessage();
      return;
    }
    // Matching locator fields alone cannot confirm a usable controller.
    if(!validAdmission(p)||p.id!==target.id||p.room!==target.room)throw Error('invalid_resume_confirmation');
    beginSession(p);
  }catch{retryMessage();}
  finally{
    joiningRoom=false;$('quick').disabled=$('solo').disabled=false;syncArenaOption();
    retry?.removeAttribute('aria-disabled');
    if(focusedRetry&&!session&&retry.hidden&&!document.hidden&&
      (document.activeElement===retry||document.activeElement===document.body)){
      const access=$('lobby-access');
      (access.hidden?$('submit'):access).focus({preventScroll:true});
    }
  }
}
const arenaChoice=form.elements.arena,preferredArena=readLocalSetting(arenaPreferenceKey);
if(knownArenaName(preferredArena))arenaChoice.value=preferredArena;
arenaChoice.addEventListener('change',event=>{
 if(event.isTrusted===true&&!arenaChoice.disabled&&knownArenaName(arenaChoice.value))
  saveLocalSetting(arenaPreferenceKey,arenaChoice.value);
 paintTrainingLobbyRecord();
});
addEventListener('storage',event=>{
 if(event.isTrusted!==true||(event.key!==practiceBestKey&&event.key!==null))return;
 refreshPracticeBestMemory(event.newValue===null);paintTrainingLobbyRecord();
});
refreshPracticeBestMemory();
let joiningRoom=false;
const quickConfirmButton=$('check-quick-admission');
let pendingQuickAdmission=null,quickConfirmExpiry;
function setPendingQuickAdmission(attempt=null){
 clearTimeout(quickConfirmExpiry);
 pendingQuickAdmission=attempt;
 if(!quickConfirmButton)return;
 quickConfirmButton.hidden=!attempt;
 const arenaName=knownArenaName(attempt?.arena);
 quickConfirmButton.textContent=arenaName?'Проверить прошлый поиск · '+arenaName:'Проверить прошлый поиск';
 if(attempt)quickConfirmExpiry=setTimeout(()=>{
   if(pendingQuickAdmission!==attempt||joiningRoom)return;
   if(document.activeElement===quickConfirmButton)focusQuickLobbyChoice();
   setPendingQuickAdmission();
 },Math.max(0,attempt.until-performance.now()));
}
function focusQuickLobbyChoice(){
 const quick=$('quick');
 (quick.hidden?$('submit'):quick).focus({preventScroll:true});
}
function freshQuickAdmission(arena){
 if(!quickConfirmButton||!globalThis.crypto?.getRandomValues)return null;
 try{
  const bytes=globalThis.crypto.getRandomValues(new Uint8Array(32));
  const proof=btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
  return {proof,arena,until:performance.now()+25000};
 }catch{return null;}
}
function validAdmission(p){
 return Boolean(p&&typeof p.room==='string'&&/^[A-HJ-NP-Z2-9]{6}$/.test(p.room)&&
   typeof p.id==='string'&&/^[A-Za-z0-9_-]{12}$/.test(p.id)&&typeof p.token==='string'&&p.token&&Number.isSafeInteger(p.seq));
}
const nicknameInput=form.elements.nick,nicknamePreview=$('nickname-preview'),nicknameShown=nicknamePreview?.querySelector?.('bdi');
if(nicknameShown){
 // Match the server's admission display limit without changing what is sent.
 const showMatchNickname=()=>{
  const units=Array.from(nicknameInput.value.trim().replace(/[\p{Cc}\p{Cf}]/gu,''));
  nicknamePreview.hidden=units.length<=18;
  nicknameShown.textContent=nicknamePreview.hidden?'':units.slice(0,18).join('');
 };
 nicknameInput.addEventListener('input',showMatchNickname);
 showMatchNickname();
}
form.elements.room.addEventListener('input',editFriendCode);
form.elements.room.addEventListener('paste',pasteRoomInvite);
const clearFriendCode=$('clear-friend-code');
if(clearFriendCode)clearFriendCode.onclick=()=>{
 if(joiningRoom)return;
 const room=form.elements.room;
 room.value='';room.focus({preventScroll:true});editFriendCode();
};
const roomNameInput=form.elements.roomName;
roomNameInput?.addEventListener('input',()=>{
 roomNameInput.removeAttribute('aria-invalid');lobbyMessage();
});
function revealLobbyControl(element){
 const box=element.getBoundingClientRect(),viewport=window.visualViewport;
 const top=viewport?.offsetTop??0,bottom=top+(viewport?.height??window.innerHeight);
 if(box.top<top||box.bottom>bottom)element.scrollIntoView({block:'center',behavior:'instant'});
}
if(form.elements.roomAccess&&form.elements.roomPassword){
 const password=form.elements.roomPassword,toggle=$('room-password-toggle');
 const canTogglePassword=()=>!document.hidden&&!joiningRoom&&!session&&!toggle.hidden&&!toggle.disabled&&!password.disabled;
 const passwordSelection=()=>[password.selectionStart,password.selectionEnd,password.selectionDirection];
 let editingTouch=null;
 let passwordEditRevision=0;
 for(const type of ['pointerdown','keydown','blur'])password.addEventListener(type,()=>{passwordEditRevision++;});
 toggle?.addEventListener('pointerdown',event=>{
  if(!event.isPrimary)return;
  // Read before the tap can dismiss the browser's selection handles.
  editingTouch=event.isTrusted===true&&event.pointerType==='touch'&&
   document.activeElement===password&&canTogglePassword()?passwordSelection():null;
 });
 toggle?.addEventListener('pointercancel',()=>{editingTouch=null;});
 toggle?.addEventListener('mousedown',event=>{
  // Suppress only the focus step of the compatibility mouse event.
  // Cancelling pointerdown can also suppress the tap's click in WebKit.
  if(editingTouch&&event.isTrusted===true&&event.button===0&&
   document.activeElement===password&&canTogglePassword())event.preventDefault();
 });
 toggle?.addEventListener('click',event=>{
  const selected=editingTouch;editingTouch=null;
  if(event.isTrusted!==true||!canTogglePassword())return;
  const selection=document.activeElement===password?
   (event.detail>0&&selected?selected:passwordSelection()):null;
  setRoomPasswordVisible(password.type==='password');
  if(selection){
   // Changing input type can reset focus/selection in some engines.
   if(document.activeElement!==password)password.focus({preventScroll:true});
   const [start,end,direction]=selection;
   if(start!==null&&end!==null){
    password.setSelectionRange(start,end,direction??'none');
    if(selected&&event.detail>0){
     const revision=++passwordEditRevision,type=password.type;
     // Chromium can reset the caret again after dispatching the tap.
     // Repair that late reset only if the player hasn't edited since.
     requestAnimationFrame(()=>{
      if(revision===passwordEditRevision&&password.type===type&&
       document.activeElement===password&&canTogglePassword()&&
       password.selectionStart===0&&password.selectionEnd===0)
       password.setSelectionRange(start,end,direction??'none');
     });
    }
   }
  }
 });
 const maskRoomPassword=(keepSelection=false)=>{
  const wasEditing=keepSelection&&!document.hidden&&password.type==='text'&&document.activeElement===password;
  const selection=wasEditing?passwordSelection():null;
  editingTouch=null;passwordEditRevision++;setRoomPasswordVisible(false);
  if(selection){
   if(document.activeElement===document.body)password.focus({preventScroll:true});
   const [start,end,direction]=selection;
   if(document.activeElement===password&&start!==null&&end!==null)password.setSelectionRange(start,end,direction??'none');
  }
 };
 document.addEventListener('visibilitychange',()=>{if(document.hidden)maskRoomPassword();});
 addEventListener('pagehide',()=>maskRoomPassword());
 // Losing the connection retires the visible value, not the room draft.
 addEventListener('offline',()=>maskRoomPassword(true));
 const access=form.elements.roomAccess,makeOpen=$('room-listing-make-open');
 const changeRoomAccess=()=>{
  setRoomPasswordVisible(false);password.value='';password.removeAttribute('aria-invalid');lobbyMessage();syncArenaOption();
 };
 access.addEventListener('change',changeRoomAccess);
 makeOpen?.addEventListener('click',event=>{
  if(event.defaultPrevented||makeOpen.hidden||makeOpen.disabled||access.disabled||access.value!=='code'||
   document.hidden||joiningRoom||session||friendCodeState(form.elements.room.value).state!=='create')return;
  access.value='open';
  // This edits the draft only. Move focus before hiding this shortcut.
  access.focus({preventScroll:true});changeRoomAccess();
  // On a very short visual viewport the confirmation can be out of view
  // even though the shortcut was visible. Avoid moving a visible select.
  revealLobbyControl(access);
 });
 form.elements.mode.addEventListener('change',()=>{
   if(form.elements.mode.value==='training'){setRoomPasswordVisible(false);password.value='';password.removeAttribute('aria-invalid');}
   syncArenaOption();
 });
 password.addEventListener('input',()=>{editingTouch=null;passwordEditRevision++;password.removeAttribute('aria-invalid');lobbyMessage();});
}
syncArenaOption();

for(const [trigger,section] of [['arcade-help-link','join-lesson'],['arcade-settings-link','arcade-settings']]){
 $(trigger)?.addEventListener('click',()=>{
  const details=$(section);
  if(!details||details.hidden)return;
  details.open=true;details.querySelector('summary')?.focus();
 });
}
$('arcade-room-jump')?.addEventListener('click',event=>{
 if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 if(session||joiningRoom)return;
 const room=form.elements.room;
 // A title doesn't summon the mobile keyboard. For a partially entered
 // code, go straight back to that field without dropping the player's draft.
 const target=!ambiguousInvite&&friendCodeState(room.value).state==='create'?($('room-editor-title')??form.elements.nick):room;
 if(target&&!target.disabled)target.focus();
});
function paintArcadeArena(){
 const title=$('title'),hero=$('arcade-hero'),note=$('arcade-arena-tip'),swap=$('arcade-arena-swap');
 if(!title||!hero)return;
 const ice=form.elements.arena.value==='ice';
 hero.dataset.arena=ice?'ice':'night';
 title.textContent=ice?'Лёд':'Ночной биом';
 if(swap)swap.textContent=ice?'В ночной биом':'На лёд';
 if(note){note.hidden=!ice;note.textContent=ice?'На льду отпускай рывок перед поворотом.':'';}
}
form.elements.arena.addEventListener?.('change',()=>{
 const announce=$('arcade-arena-announcement');
 if(announce?.textContent)announce.textContent='';
 paintArcadeArena();
});paintArcadeArena();
$('arcade-arena-swap')?.addEventListener('click',event=>{
 const choice=form.elements.arena,hero=$('arcade-hero');
 if(event.isTrusted!==true||!hero||hero.hidden||choice.disabled||joiningRoom||session)return;
 choice.value=choice.value==='ice'?'night':'ice';
 saveLocalSetting(arenaPreferenceKey,choice.value);
 // One shared selection drives Quick, Training and private-room creation.
 paintTrainingLobbyRecord();paintArcadeArena();
 const announce=$('arcade-arena-announcement');
 // An explicit switch announces the new choice, not the label for the
 // next switch. A select already reports its own value through the browser.
 if(announce&&getComputedStyle(announce).getPropertyValue('--snake-arena-clip').trim()==='1')
  announce.textContent='Выбрана арена: '+knownArenaName(choice.value);
});
form.onsubmit=e=>{e.preventDefault();void joinRoom('regular');};
$('solo').onclick=()=>joinRoom('training');
if(measuredTraining&&frameDetailInput&&frameTimingMeter){
 measuredTraining.hidden=false;
 measuredTraining.addEventListener('click',async event=>{
  if(event.isTrusted!==true||session||joiningRoom||ambiguousInvite||document.hidden||quickPageParked||
     measuredTraining.getAttribute('aria-disabled')==='true')return;
  if(navigator.onLine!==false&&!preferences.frameDetail){
   frameDetailInput.checked=true;
   savePreferences();
  }
  measuredTraining.setAttribute('aria-disabled','true');
  try{await joinRoom('training',false,false,null,undefined,false,measuredTraining);}
  finally{measuredTraining.removeAttribute('aria-disabled');}
 });
}

$('quick').onclick=()=>joinRoom('quick');
if(lessonEntry)lessonEntry.onclick=()=>joinRoom('training',true);
if(wideEntry)wideEntry.onclick=()=>joinRoom('training',false,true);
if(wideChallengeEntry)wideChallengeEntry.onclick=()=>joinRoom('training',false,true,null,undefined,true);
async function loadTrainingLesson(controller){
 let timer;
 const cancel=()=>controller.abort();
 const visibility=()=>{if(document.hidden)cancel();};
 document.addEventListener('visibilitychange',visibility);
 addEventListener('pagehide',cancel);addEventListener('offline',cancel);
 try{
  if(document.hidden||quickPageParked||navigator.onLine===false)cancel();
  if(controller.signal.aborted)throw Error('training_lesson_parked');
  // A pending import is not a request for a seat. Retire this click if
  // the user leaves the screen or loses network before posting /room.
  const module=await Promise.race([
   import('./training-lesson.js'),
   new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('training_lesson_timeout')),5000);
    controller.signal.addEventListener('abort',()=>reject(Error('training_lesson_parked')),{once:true});
   })
  ]);
  return module.makeTrainingLesson();
 }finally{
  clearTimeout(timer);
  document.removeEventListener('visibilitychange',visibility);
  removeEventListener('pagehide',cancel);removeEventListener('offline',cancel);
 }
}
const offlineAdmissionNotice='Нет связи. Запрос не отправлен. Подключись к интернету и попробуй снова.';
async function joinRoom(intent,withLesson=false,withWide=false,directoryTrigger=null,arenaOverride,withWideChallenge=false,trainingTrigger=null){
  if(joiningRoom||session||ambiguousInvite)return;
  const showAdmission=(msg,access,refresh)=>lobbyMessage(msg,access,refresh,Boolean(directoryTrigger));
  if(navigator.onLine===false){showAdmission(offlineAdmissionNotice);return;}
  const delegated=intent==='quick'||intent==='training';
  const requested=friendCodeState(form.elements.room.value);
  if(!delegated&&(selectedDirectoryGone||selectedDirectoryBlock||checkingListedSelection)&&requested.code===selectedDirectoryCode)return;
  setRoomPasswordVisible(false);
  if(!delegated&&requested.state!=='create'&&requested.state!=='ready'){
   syncArenaOption();return;
  }
  const roomMode=delegated?intent:form.elements.mode.value;
  const createNamed=!delegated&&!requested.code&&roomMode!=='training';
  const nameInput=form.elements.roomName;
  const rawName=createNamed&&nameInput?nameInput.value:'';
  const roomName=rawName.trim();
  if(rawName!==''&&(Array.from(roomName).length>32||/[<>\uD800-\uDFFF\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(rawName))){
   showAdmission(errors.invalid_room_name);nameInput.setAttribute('aria-invalid','true');nameInput.focus();return;
  }
  const pw=form.elements.roomPassword;
  const fromDirectory=!delegated&&Boolean(requested.code)&&requested.code===selectedDirectoryCode;
  const nextRound=fromDirectory&&selectedDirectoryNext;
  const access=!delegated&&!requested.code&&form.elements.mode.value!=='training'?form.elements.roomAccess?.value:null;
  const usesPassword=Boolean(!delegated&&(requested.code?roomNeedsPassword:access==='password'));
  if(usesPassword&&(!pw?.value||(access==='password'&&pw.value.length<6))){
   showAdmission(access==='password'?errors.invalid_room_password:'Введи пароль комнаты.');
   pw?.setAttribute('aria-invalid','true');pw?.focus();return;
  }
  setPendingQuickAdmission();
  // Snapshot the choice before any asynchronous lesson load or join response.
  const arena=knownArenaName(arenaOverride)?arenaOverride:form.elements.arena.value;
  const arenaName=knownArenaName(arena);
  const attempt=intent==='quick'?freshQuickAdmission(arena):null;
  const failUnconfirmed=()=>{
    if(attempt&&performance.now()<attempt.until){
      setPendingQuickAdmission(attempt);
      showAdmission('Вход не подтверждён. Можно проверить прошлый поиск'+(arenaName?' · '+arenaName:'')+', не начиная новый.');
    }else showAdmission(uncertain);
  };
  joiningRoom=true;syncArenaOption();
  const trigger=withWideChallenge?wideChallengeEntry:withWide?wideEntry:withLesson?lessonEntry:intent==='quick'?$('quick'):intent==='training'?(trainingTrigger??$('solo')):directoryTrigger??$('submit');
  const restoreFocus=Boolean(trigger&&document.activeElement===trigger);
  lobbyTrigger=trigger;
  $('submit').disabled=$('quick').disabled=$('solo').disabled=true;
  if(lessonEntry)lessonEntry.disabled=true;
  if(wideEntry)wideEntry.disabled=true;
  showAdmission(intent==='quick'&&arenaName?'Подключаю поиск · '+arenaName+'…':intent==='quick'?'Подключаю поиск…':intent==='training'?'Готовлю тренировку…':'Подключаюсь…');
  let slowTimer,deadlineTimer,directoryNeedsRefresh=false,refocusPassword=false;
  const admission=new AbortController();
  const uncertain='Вход не подтверждён. Проверь связь и реши, начинать ли новую попытку.';
  try{
    let trainingLesson=null;
    if(withLesson){
      try{trainingLesson=await loadTrainingLesson(admission);}
      catch{
       showAdmission(admission.signal.aborted?
        'Урок не начат. Открой его ещё раз, когда будешь готов.':
        'Урок не загрузился. Можно запустить обычную тренировку.');
       return;
      }
    }
    slowTimer=setTimeout(()=>showAdmission('Сервер отвечает дольше обычного. Всё ещё жду входа…'),3000);
    // A lost response may follow a committed seat. Never replay this POST or
    // suggest that stopping the browser wait proves a server-side rollback.
    deadlineTimer=setTimeout(()=>admission.abort(),12000);
    const r=await fetch('/room',{method:'POST',signal:admission.signal,redirect:'error',headers:{'Content-Type':'application/json',...admissionProtocol,...(attempt?{'X-Snake-Quick-Attempt':attempt.proof}:{}),...(withWide?wideHeader:{})},body:JSON.stringify({nick:form.elements.nick.value,code:delegated?'':requested.code,mode:roomMode,arena,...(withWide?{practice:'wide'}:{}),...(access&&access!=='code'?{roomAccess:access}:{}),...(usesPassword?{roomPassword:pw.value}:{}),...(nextRound?{nextRound:true}:{}),...(roomName?{roomName}:{})})});
    const p=await r.json();
    if(admission.signal.aborted){failUnconfirmed();return;}
    if(r.status===401&&p?.error==='staging_access_required'){
      if(!directoryTrigger||!showDirectoryAccessExpiry?.(directoryTrigger))showAdmission(terminalMessages.access,true);
      return;
    }
    // An explicit version refusal is not an ambiguous admission. Offer
    // reload, but never replay the original request or navigate by itself.
    if(r.status===409&&p?.error==='client_upgrade_required'){showAdmission(refreshHint,false,true);return;}
    if(r.status===403&&p?.error==='room_password_required'&&requested.code&&pw){
      roomNeedsPassword=true;pw.value='';pw.setAttribute('aria-invalid','true');syncArenaOption();
      showAdmission(usesPassword?'Пароль не подошёл. Попробуй ещё раз.':'Для входа нужен пароль комнаты.');
      refocusPassword=true;
      return;
    }
    if(r.status===503&&p?.error==='room_limit'&&(delegated||!requested.code)){
      const message=roomMode==='quick'?'Новый быстрый матч сейчас не открыть.':
       roomMode==='training'?'Новую онлайн-тренировку сейчас не открыть.':errors.room_limit;
      const browse=$('lobby-browse-existing-rooms');
      showAdmission(message+(browse&&$('room-directory')?' Проверь существующие комнаты в списке.':' Попробуй позже.'));
      if(browse&&$('room-directory')){
       browse.hidden=false;
       const classic=$('lobby-capacity-classic');
       if(roomMode==='training'&&classic?.getAttribute('data-classic-ready')==='true')classic.hidden=false;
       const hint=$('lobby-capacity-hint'),hintText=$('lobby-capacity-copy');
       const anchor=trigger??$('lobby-status');
       if(hint&&hintText&&anchor?.insertAdjacentElement){
        hintText.textContent=message;
        anchor.insertAdjacentElement('afterend',hint);
        hint.hidden=false;
       }
      }
      return;
    }
    if(!r.ok){
      if(p?.error==='invalid_room_name'&&createNamed&&nameInput){nameInput.setAttribute('aria-invalid','true');}
      directoryNeedsRefresh=fromDirectory&&['round_in_progress','start_pending','settlement_pending',
        'room_full','room_not_found','next_round_unavailable'].includes(p?.error);
      const specific=fromDirectory&&p?.error==='round_in_progress'?
        'Раунд уже начался. Если есть место, выбери «На следующий раунд» в списке комнат.':
        p?.error==='start_pending'?(fromDirectory?'Раунд запускается. Загляни в обновлённый список комнат.':
          'Комната запускает раунд. Войди после его окончания.'):
        p?.error==='quick_unavailable'?'Быстрые матчи сейчас недоступны.':errors[p?.error];
      const activeList=$('lobby-find-active-room');
      if(!fromDirectory&&requested.code&&activeList&&['round_in_progress','start_pending','settlement_pending'].includes(p?.error)){
       showAdmission('Комната занята раундом. Если она видна в списке, там можно проверить место на следующий раунд.');
       activeList.hidden=false;
      }else if(typeof specific==='string')showAdmission(specific);else failUnconfirmed();
      return;
    }
    if(!validAdmission(p)||(attempt&&p.quick!==true)){failUnconfirmed();return;}
    if(pw){pw.value='';pw.removeAttribute('aria-invalid');}
    // A password uses the editor to submit, but started from a directory
    // card. Return to that browsing position rather than the submit button.
    if(fromDirectory&&!directoryTrigger){
      const directory=$('room-directory');
      lobbyTrigger=directory?.querySelector('button[data-room-code="'+requested.code+'"]')??
        directory?.querySelector('summary')??trigger;
    }
    if(selectedDirectoryCode&&requested.code===selectedDirectoryCode)form.elements.room.value='';
    selectedDirectoryCode='';selectedDirectoryTitle='';selectedDirectoryNext=false;selectedDirectoryGone=false;selectedDirectoryBlock='';roomNeedsPassword=false;
    beginSession(p,trainingLesson,withWideChallenge);
  }catch{failUnconfirmed();}
  finally{
    clearTimeout(slowTimer);clearTimeout(deadlineTimer);
    joiningRoom=false;$('quick').disabled=$('solo').disabled=false;if(lessonEntry)lessonEntry.disabled=false;if(wideEntry)wideEntry.disabled=false;syncArenaOption();
    const directoryRefresh=directoryTrigger&&$('room-directory-refresh-client');
    if(!session&&!document.hidden&&directoryRefresh&&!directoryRefresh.hidden&&$('room-directory')?.open&&
       (document.activeElement===directoryTrigger||document.activeElement===document.body)){
      directoryRefresh.focus();
    }else if(!session&&refocusPassword&&!document.hidden&&pw&&!pw.disabled&&
       (document.activeElement===document.body||document.activeElement===trigger||document.activeElement===pw)){
      // Wait until syncArenaOption has made the password editable again.
      // Keep focus wherever the player moved it while the request was pending.
      pw.focus();
    }else if(!session&&restoreFocus&&document.activeElement===document.body&&!document.hidden){
      // A native disabled button may drop keyboard focus. Recover it only
      // when the user has not moved to another control while waiting.
      const next=[$('lobby-access'),$('lobby-refresh-client'),quickConfirmButton,trigger]
       .find(button=>button&&!button.hidden&&!button.disabled);
      next?.focus({preventScroll:next===trigger});
    }
    if(!session&&directoryNeedsRefresh)requestRoomDirectoryRefresh?.({refused:true});
  }
}
if(quickConfirmButton)quickConfirmButton.onclick=async()=>{
  const attempt=pendingQuickAdmission;
  if(!attempt||session||joiningRoom)return;
  if(performance.now()>=attempt.until){setPendingQuickAdmission();return;}
  if(navigator.onLine===false){lobbyMessage(offlineAdmissionNotice);return;}
  const wasFocused=document.activeElement===quickConfirmButton;
  joiningRoom=true;syncArenaOption();
  quickConfirmButton.disabled=$('quick').disabled=$('solo').disabled=true;
  if(lessonEntry)lessonEntry.disabled=true;
  if(wideEntry)wideEntry.disabled=true;
  lobbyMessage('Проверяю прошлый поиск…');
  const stillOwnsFocus=()=>wasFocused&&(document.activeElement===quickConfirmButton||document.activeElement===document.body);
  let restoreChoice=false;
  try{
    // This endpoint can only return the previous admission. It never joins
    // a queue or falls back to issuing a new POST /room.
    const response=await fetch('/quick-admission',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json',...admissionProtocol,'X-Snake-Quick-Attempt':attempt.proof},
      signal:requestTimeoutSignal(3500),body:'{}'});
    const answer=await response.json();
    if(response.status===401&&answer?.error==='staging_access_required'){
      setPendingQuickAdmission();lobbyMessage(terminalMessages.access,true);
      if(stillOwnsFocus())$('lobby-access').focus({preventScroll:true});
      return;
    }
    if(response.status===200&&validAdmission(answer)&&answer.quick===true){
      if(document.hidden||quickPageParked){
        lobbyMessage('Можно проверить прошлый поиск ещё раз после возврата в игру.');return;
      }
      setPendingQuickAdmission();beginSession(answer);return;
    }
    if(response.status===409&&answer?.error==='quick_attempt_closed'){
      restoreChoice=true;setPendingQuickAdmission();lobbyMessage('Прошлая заявка уже закрыта. Новый поиск не начат.');return;
    }
    if(response.status===404&&answer?.error==='not_found'){
      restoreChoice=true;setPendingQuickAdmission();lobbyMessage('Этот сервер не может проверить прошлый поиск. Новый поиск не начат.');return;
    }
    lobbyMessage('Прошлый поиск не подтверждён. Новый поиск не начат.');
  }catch{lobbyMessage('Прошлый поиск не подтверждён. Новый поиск не начат.');}
  finally{
    joiningRoom=false;quickConfirmButton.disabled=$('quick').disabled=$('solo').disabled=false;
    if(lessonEntry)lessonEntry.disabled=false;if(wideEntry)wideEntry.disabled=false;
    if(pendingQuickAdmission===attempt){
      if(performance.now()>=attempt.until)restoreChoice=true;
      setPendingQuickAdmission(performance.now()<attempt.until?attempt:null);
    }
    syncArenaOption();
    if(restoreChoice&&stillOwnsFocus())focusQuickLobbyChoice();
  }
};
// Searching only filters the already-advertised rooms; no new query is sent.
function roomDirectorySearchKey(value){
 return String(value??'').normalize('NFC').trim().toLocaleLowerCase('ru').replace(/ё/g,'е');
}
function roomOffersNextRound(entry){
 return entry.mode==='timed'&&entry.phase==='busy'&&entry.players<entry.capacity&&entry.canQueueNext===true;
}
const roomSecondsRu=new Intl.NumberFormat('ru-RU',{useGrouping:false,maximumFractionDigits:3});
function roomDirectoryRule(entry){
 if(entry.mode==='sandbox')return (entry.rules==='v2'?'боты и бонусы · ':'')+'без таймера и монет';
 const ms=entry.roundDurationMs;
 // Older servers omit this optional fact. Don't invent the duration or
 // disallow entry when only the extra information is unavailable.
 return Number.isSafeInteger(ms)&&ms>0&&ms<=86_400_000?
  'до '+roomSecondsRu.format(ms/1000)+' с':'';
}
function matchesRoomFilter(entry,query,access,mode='all',arena='all'){
 if((mode!=='all'&&entry.mode!==mode)||(arena!=='all'&&entry.arena!==arena))return false;
 const seats=entry.phase==='joinable'&&entry.players<entry.capacity;
 // Older servers only advertise "busy". New lists distinguish live
 // rounds from countdown and finalization; do not conflate those phases.
 const playing=entry.phase==='busy'&&(entry.roundStage===undefined||entry.roundStage==='playing');
 if((access==='seats'&&!seats)||(access==='open'&&(!seats||entry.locked))||
  (access==='locked'&&(!seats||!entry.locked))||
  (access==='next'&&!roomOffersNextRound(entry))||(access==='busy'&&!playing))return false;
 return !query||[entry.name,entry.host,entry.code].some(value=>roomDirectorySearchKey(value).includes(query));
}
function normalizeRoomDirectory(entries,usableRow){
 const rows=new Map(),conflicts=new Set();
 let partial=false;
 for(const entry of entries){
  if(!usableRow(entry)){partial=true;continue;}
  if(rows.has(entry.code)){
   rows.delete(entry.code);conflicts.add(entry.code);partial=true;continue;
  }
  if(!conflicts.has(entry.code))rows.set(entry.code,entry);
 }
 return {rows:[...rows.values()],partial};
}
// A catalogue selection is still an ordinary server-authoritative join.
if(form.elements.roomAccess&&form.elements.roomPassword){
 const directory=$('room-directory'),list=$('room-directory-rows'),
  message=$('room-directory-status'),reload=$('refresh-room-directory'),accessButton=$('room-directory-access');
 const filters=$('room-directory-filters'),queryInput=$('room-filter-query'),accessFilter=$('room-filter-access'),
  modeFilter=$('room-filter-mode'),arenaFilter=$('room-filter-arena'),
  filterStatus=$('room-filter-status'),resetFilters=$('room-filter-reset'),showLocked=$('room-filter-show-locked'),
  filterOptions=$('room-filter-options'),filterSummary=$('room-filter-summary');
 const routes=$('room-directory-entry-tools'),availability=$('room-directory-availability'),
  emptyOpen=$('room-directory-empty-open'),
  browseExisting=$('lobby-browse-existing-rooms'),
  activeList=$('lobby-find-active-room'),linkTarget=$('room-directory-link-target'),
  directorySummary=directory?.querySelector?.('summary');
 const pw=form.elements.roomPassword,cardsByCode=new Map();
 const passwordBack=$('room-password-back');
 passwordBack?.addEventListener('click',()=>{
  if(passwordBack.hidden||passwordBack.disabled||gateBlocked||joiningRoom||session||
   !roomNeedsPassword||!selectedDirectoryCode||
   friendCodeState(form.elements.room.value).code!==selectedDirectoryCode)return;
  // Preserve this room's draft, but never scroll back with the secret shown.
  setRoomPasswordVisible(false);
  if(!directory.open)directory.open=true;
  const card=cardsByCode.get(selectedDirectoryCode);
  (card&&!card.li.hidden&&card.button.isConnected?card.button:directorySummary)?.focus();
 });

 let fetching=false,lastRows='',confirmedList=false,refreshAfterFetch=null,gateBlocked=false,pausedForNetwork=false,gateRevision=0;
 let directoryParked=false,directoryPageCached=false,lifecycleRevision=0,directoryRead=null;
 let soughtCode='',highlighted=null,inviteOutsideFilters=false;
 function clearLinkTarget(reapply=false){
  soughtCode='';
  const wasPinned=inviteOutsideFilters;
  inviteOutsideFilters=false;
  highlighted?.removeAttribute('data-invited-room');highlighted=null;
  if(linkTarget){linkTarget.hidden=true;linkTarget.textContent='';}
  if(reapply&&wasPinned)applyRoomFilters();
 }
 form.elements.room.addEventListener('input',()=>clearLinkTarget(true));
 $('clear-friend-code')?.addEventListener('click',()=>clearLinkTarget(true));
 function showLinkTarget(partial){
  if(highlighted&&!list.contains(highlighted)){
   // A partial response is not proof that the room closed.
   clearLinkTarget();
   if(linkTarget&&!partial){
    linkTarget.textContent='Комнаты по приглашению больше нет в списке.';
    linkTarget.hidden=false;
   }
   return;
  }
  if(highlighted){
   const current=cardsByCode.get(highlighted.dataset.roomCode);
   const verified=Boolean(current&&current.button===highlighted&&!current.unconfirmed);
   // Keep the same node (and its focus) if only the room data became
   // unconfirmed. Restore its invite marker when the row is fresh again.
   highlighted.toggleAttribute('data-invited-room',verified);
   if(linkTarget)linkTarget.hidden=!verified;
  }
  if(!soughtCode)return;
  const code=soughtCode;
  if(friendCodeState(form.elements.room.value).code!==code){soughtCode='';return;}
  const entry=cardsByCode.get(code),card=entry&&!entry.unconfirmed?entry:null;
  if(partial&&!card)return; // A missing or conflicting row does not prove absence.
  soughtCode='';
  if(linkTarget){
   linkTarget.textContent=card?'Комната по приглашению найдена: '+code+'.':
    'Этой комнаты нет в доступном списке. Дождись конца раунда или попроси друга проверить код.';
   linkTarget.hidden=false;
  }
  if(!card)return;
  highlighted=card.button;highlighted.setAttribute('data-invited-room','');
  // The explicitly opened invite can add one card without taking over
  // the search. If the player moved on, do not move focus or expand it.
  if(document.hidden||document.activeElement!==directorySummary){
   if(linkTarget&&card.li.hidden)linkTarget.textContent='Комната '+code+' найдена, но скрыта фильтрами.';
   return;
  }
  if(card.li.hidden){
   inviteOutsideFilters=true;
   applyRoomFilters();
   if(linkTarget)linkTarget.textContent='Комната '+code+' показана по приглашению. Фильтры не изменены.';
  }
  if(!card.li.hidden)card.button.focus();
 }
 function showEmptyOpen(show,{freshRows=false}={}){
  if(!emptyOpen||emptyOpen.hidden===!show)return;
  const wasFocused=document.activeElement===emptyOpen;
  emptyOpen.hidden=!show;
  if(!show&&wasFocused&&directory.open&&!document.hidden){
   // A regular refresh can replace the focused empty-state shortcut.
   // Offer a visible non-joining action, not an offscreen summary or a seat.
   if(freshRows&&filterSummary&&filters&&!filters.hidden){
    filterSummary.focus({preventScroll:true});revealLobbyControl(filterSummary);
   }
   else directorySummary?.focus({preventScroll:true});
  }
 }
 function openEditor(create,visibility=false,publicDefault=false){
  if(gateBlocked||joiningRoom||session||!directory.open)return;
  if(create&&(ambiguousInvite||form.elements.room.value)){form.elements.room.value='';editFriendCode();}
  if(visibility&&form.elements.mode.value==='training'){
   form.elements.mode.value='timed';syncArenaOption();
  }
  if(publicDefault&&form.elements.roomAccess.value!=='open'){
   form.elements.roomAccess.value='open';
   form.elements.roomAccess.dispatchEvent(new Event('change'));
  }
  directory.open=false;
  (visibility?form.elements.roomAccess:create?form.elements.mode:form.elements.room).focus();
 }
 emptyOpen?.addEventListener('click',()=>{
  if(emptyOpen.hidden||!confirmedList||list.children.length||navigator.onLine===false)return;
  openEditor(true,true,true);
 });
 $('room-directory-create')?.addEventListener('click',()=>openEditor(true));
 $('room-directory-visibility')?.addEventListener('click',()=>openEditor(true,true,true));
 $('room-directory-code')?.addEventListener('click',()=>openEditor(false));
 activeList?.addEventListener('click',()=>{
  if(activeList.hidden||session||joiningRoom)return;
  const target=friendCodeState(form.elements.room.value);
  if(target.state!=='ready')return;
  clearLinkTarget(true);soughtCode=target.code;
  if(directory.open){
   disableUnconfirmedRoomCards();
   void refreshDirectory('open');
  }else directory.open=true;
  directorySummary?.focus();
 });
 browseExisting?.addEventListener('click',()=>{
  if(browseExisting.hidden||session||joiningRoom||!directory)return;
  lobbyMessage();
  if(directory.open){
   disableUnconfirmedRoomCards();
   void refreshDirectory('open');
  }else directory.open=true;
  directorySummary?.focus();
 });
 $('recheck-listed-room')?.addEventListener('click',()=>{
  if(!checkingListedSelection||checkingListedSelection==='manual'||joiningRoom||session||navigator.onLine===false)return;
  void refreshDirectory('selection');
 });
 const say=text=>{if(message.textContent!==text)message.textContent=text;};
 const usableRow=r=>r&&typeof r.code==='string'&&/^[A-HJ-NP-Z2-9]{6}$/.test(r.code)&&
  typeof r.host==='string'&&typeof r.locked==='boolean'&&
  ['timed','sandbox'].includes(r.mode)&&['night','ice'].includes(r.arena)&&
  ['joinable','full','busy'].includes(r.phase)&&Number.isSafeInteger(r.players)&&r.players>=0&&
  Number.isSafeInteger(r.capacity)&&r.capacity>0;

 function paintLockedShortcut(count){
  if(!showLocked)return;
  const hide=!confirmedList||!count;
  if(hide&&document.activeElement===showLocked&&!document.hidden)(filterSummary??reload).focus({preventScroll:true});
  if(showLocked.hidden!==hide)showLocked.hidden=hide;
 }
 function applyRoomFilters(){
  if(!filters||!queryInput||!accessFilter||!filterStatus)return;
  const total=cardsByCode.size,focused=document.activeElement;
  const query=roomDirectorySearchKey(queryInput.value),access=accessFilter.value;
  const mode=modeFilter?.value??'all',arena=arenaFilter?.value??'all';
  const filtering=Boolean(query||access!=='all'||mode!=='all'||arena!=='all');
  const hideControls=!total&&!filtering;
  const losingControlFocus=(hideControls&&filters.contains(focused))||(focused===resetFilters&&!filtering);
  filters.hidden=hideControls;
  if(resetFilters)resetFilters.hidden=!filtering;
  let visible=0,verifiedTotal=0,matched=0,pinned=0,now=0,next=0,hiddenLocked=0,losingCardFocus=false;
  for(const {li,entry,button,unconfirmed} of cardsByCode.values()){
   if(!unconfirmed)verifiedTotal++;
   const match=(!unconfirmed||access==='all')&&matchesRoomFilter(entry,query,access,mode,arena);
   const fromInvite=!match&&inviteOutsideFilters&&button===highlighted;
   const show=match||fromInvite;
   if(confirmedList&&access==='open'&&!show&&!unconfirmed&&matchesRoomFilter(entry,query,'locked',mode,arena))hiddenLocked++;
   if(show){
    visible++;
    if(!unconfirmed){
     if(match)matched++;else pinned++;
     if(entry.phase==='joinable'&&entry.players<entry.capacity)now++;
     else if(roomOffersNextRound(entry))next++;
    }
   }else if(li.contains(focused))losingCardFocus=true;
   if(li.hidden===show)li.hidden=!show;
  }
  const status=filtering?(total?
   !verifiedTotal?'Совпадения пока не подтверждены. Фильтры сохранены.':
   (verifiedTotal<total?'Подтверждено по фильтру: ':'По фильтру: ')+matched+' из '+verifiedTotal+(pinned?' · +1 по приглашению.':'.'):
   'Фильтры включены. В списке пока нет комнат.'):'';
  const withShortcut=status+(hiddenLocked?' С паролем доступны: '+hiddenLocked+'.':'');
  if(filterStatus.textContent!==withShortcut)filterStatus.textContent=withShortcut;
  paintLockedShortcut(hiddenLocked);
  if(availability){
   availability.hidden=!confirmedList||!visible;
   const note=availability.hidden?'':now||next?'Войти сейчас: '+now+' · На следующий раунд: '+next:'В этих комнатах пока нельзя присоединиться.';
   if(availability.textContent!==note)availability.textContent=note;
  }
  if(!document.hidden&&losingControlFocus)(hideControls?reload:filterSummary??reload).focus({preventScroll:true});
  if(!document.hidden&&losingCardFocus&&!filters.hidden){
   const target=filterOptions&&!filterOptions.hidden?queryInput:filterSummary??reload;
   target.focus({preventScroll:true});revealLobbyControl(target);
  }
 }
 if(filterSummary&&filterOptions)filterSummary.onclick=()=>{
  const willOpen=filterOptions.hidden;
  filterOptions.hidden=!willOpen;
  filterSummary.setAttribute('aria-expanded',String(willOpen));
 };
 queryInput?.addEventListener('input',()=>{clearLinkTarget();applyRoomFilters();});
 // A separate form owner isolates implicit submission, even when a
 // software keyboard sends submit without a keydown. Keep the key
 // guard for older HTML, and leave composing text with the IME.
 $('room-directory-search-form')?.addEventListener('submit',event=>event.preventDefault());
 queryInput?.addEventListener('keydown',event=>{
  if(event.key==='Enter'&&!event.isComposing)event.preventDefault();
 });
 for(const select of [accessFilter,modeFilter,arenaFilter])select?.addEventListener('change',()=>{clearLinkTarget();applyRoomFilters();});
 if(showLocked&&accessFilter)showLocked.onclick=()=>{
  if(showLocked.hidden||!confirmedList||!directory.open||gateBlocked||joiningRoom||session||navigator.onLine===false)return;
  clearLinkTarget();accessFilter.value='locked';applyRoomFilters();
 };
 if(resetFilters&&queryInput&&accessFilter)resetFilters.onclick=()=>{
  clearLinkTarget();queryInput.value='';
  for(const select of [accessFilter,modeFilter,arenaFilter])if(select)select.value='all';
  applyRoomFilters();
 };
 function blockDirectoryGate(restoreFocus,clearAdmission=false){
  gateRevision++;gateBlocked=true;pausedForNetwork=false;refreshAfterFetch=null;
  clearLinkTarget();list.replaceChildren();cardsByCode.clear();lastRows='';confirmedList=false;paintLockedShortcut(0);showEmptyOpen(false);
  confirmListedSelection(false);
  if(availability){availability.hidden=true;availability.textContent='';}
  if(routes)routes.hidden=true;
  if(filters)filters.hidden=true;
  if(filterStatus)filterStatus.textContent='';
  say(terminalMessages.access);
  if(accessButton){
   if(clearAdmission)lobbyMessage();
   accessButton.hidden=false;
   if(restoreFocus)accessButton.focus();
  }else{
   lobbyMessage(terminalMessages.access,true);
   if(restoreFocus)$('lobby-access').focus();
  }
 }
 showDirectoryAccessExpiry=trigger=>{
  if(!directory.open)return false;
  const active=document.activeElement;
  blockDirectoryGate(!document.hidden&&(active===trigger||active===document.body||list.contains(active)),true);
  return true;
 };
 function confirmListedSelection(checking){
  if(checkingListedSelection===checking)return;
  const retry=$('recheck-listed-room'),restore=!checking&&document.activeElement===retry&&!document.hidden;
  checkingListedSelection=checking;syncArenaOption();
  if(restore)(!pw.disabled&&!pw.closest('[hidden]')?pw:$('clear-friend-code'))?.focus({preventScroll:true});
 }
 const unconfirmedRoomLabel='Доступность не подтверждена · Обнови список';
 function markRoomCardUnconfirmed(card){
  card.unconfirmed=true;
  const {button,info,action}=card;
  button.setAttribute('aria-disabled','true');button.dataset.availability='unconfirmed';
  if(!action.hidden)action.hidden=true;
  if(action.textContent)action.textContent='';
  // A stale name can remain as a landmark, but not a join action or count.
  if(info.textContent!==unconfirmedRoomLabel)info.textContent=unconfirmedRoomLabel;
 }
 function disableUnconfirmedRoomCards(){
  // Preserve the nodes and keyboard focus. A successful response must
  // repaint availability even if its list is byte-identical to the cache.
  lastRows='';confirmedList=false;paintLockedShortcut(0);showEmptyOpen(false);
  if(highlighted){
   highlighted.removeAttribute('data-invited-room');
   if(linkTarget)linkTarget.hidden=true;
  }
  if(availability){availability.hidden=true;availability.textContent='';}
  for(const card of cardsByCode.values())markRoomCardUnconfirmed(card);
  applyRoomFilters();
 }
 function markDirectoryUnavailable(note){
  disableUnconfirmedRoomCards();
  if(selectedDirectoryCode&&!selectedDirectoryGone)confirmListedSelection('unconfirmed');
  say(note);
 }
 const hasListedSelection=()=>Boolean(selectedDirectoryCode&&!selectedDirectoryGone);
 function retireDirectoryRead(){
  lifecycleRevision++;refreshAfterFetch=null;directoryRead?.abort();
 }
 function pauseDirectoryForNetwork(){
  if(session||gateBlocked||(!directory.open&&!hasListedSelection()))return;
  if(!pausedForNetwork)retireDirectoryRead();
  pausedForNetwork=true;disableUnconfirmedRoomCards();
  if(hasListedSelection())confirmListedSelection('offline');
  say('Нет связи. Список обновится автоматически после подключения.');
 }
 function placeRows(rows,cursor){
  for(const node of rows){
   if(node!==cursor)list.insertBefore(node,cursor);
   cursor=node.nextSibling;
  }
 }
 async function refreshDirectory(manual=false){
  const selected=manual==='selection'&&hasListedSelection()?selectedDirectoryCode:null;
  const hasReadTarget=()=>directory.open||Boolean(selected&&selected===selectedDirectoryCode&&hasListedSelection()&&
   friendCodeState(form.elements.room.value).code===selected);
  if(!hasReadTarget()||session||document.hidden||directoryParked||joiningRoom||(gateBlocked&&!manual))return;
  if(navigator.onLine===false){pauseDirectoryForNetwork();return;}
  if(fetching){
   // A click can come after the earlier request already captured old rooms.
   // Preserve one manual refresh without overlapping requests.
   if(manual){if(manual==='selection'||!['button','selection'].includes(refreshAfterFetch))refreshAfterFetch=manual;say('Обновляю список…');}
   return;
  }
  fetching=true;
  const read=scopedRequestAbort(4500);directoryRead=read;
  if(selected)confirmListedSelection('manual');
  list.setAttribute('aria-busy','true');
  const revision=gateRevision,visit=lifecycleRevision;
  if(manual||pausedForNetwork)say('Обновляю список…');
  try{
   const response=await fetch('/rooms',{cache:'no-store',redirect:'error',signal:read.signal});
   const body=await response.json();
   if(read.signal.aborted)throw Error('directory_read_aborted');
   if(revision!==gateRevision||visit!==lifecycleRevision||refreshAfterFetch||!hasReadTarget()||session||document.hidden||directoryParked||joiningRoom||navigator.onLine===false)return;
   if(response.status===401&&body?.error==='staging_access_required'){
    const active=document.activeElement;
    blockDirectoryGate(directory.open&&(active===reload||list.contains(active)||filters?.contains(active)||routes?.contains(active)));
    if(selected&&!directory.open){
     confirmListedSelection('unconfirmed');lobbyMessage(terminalMessages.access,true);
     if(active===$('recheck-listed-room')&&!document.hidden)$('lobby-access')?.focus({preventScroll:true});
    }
    return;
   }
   const draining=response.status===503&&body?.error==='server_draining';
   if(!draining&&(!response.ok||!Array.isArray(body?.rooms)))throw Error('bad_directory');
   gateBlocked=false;pausedForNetwork=false;
   if(routes)routes.hidden=false;
   if(accessButton&&!accessButton.hidden){
    const wasFocused=document.activeElement===accessButton;
    accessButton.hidden=true;
    if(wasFocused)reload.focus({preventScroll:true});
   }
   if(draining){
    // Known maintenance is not a broken connection. Keep the existing
    // focused card, but the next join still requires a fresh room list.
    markDirectoryUnavailable(drainHint);
    return;
   }
   const {rows,partial}=normalizeRoomDirectory(body.rooms,usableRow);
   const fingerprint=JSON.stringify([partial,rows]);
   if(lastRows!==fingerprint){
    const focused=document.activeElement,focusedRow=list.contains(focused)?focused.parentNode:null;
    const cards=[],seen=new Set();
    for(const entry of rows){
     if(seen.has(entry.code))continue;
     seen.add(entry.code);
     let card=cardsByCode.get(entry.code);
     if(!card){
      const li=document.createElement('li'),button=document.createElement('button'),
       title=document.createElement('bdi'),info=document.createElement('small'),action=document.createElement('span');
      button.type='button';button.className='secondary room-entry';button.dataset.roomCode=entry.code;
      action.className='room-card-action';
      button.append(title,info,action);li.append(button);
      card={li,button,title,info,action};cardsByCode.set(entry.code,card);
     }
     card.entry=entry;card.unconfirmed=false;
     const {li,button,title,info,action}=card;
     const heading=(typeof entry.name==='string'&&entry.name?entry.name:'Комната '+entry.host)+' · '+entry.code;
     if(title.textContent!==heading)title.textContent=heading;
     const phase=entry.phase,full=phase==='full'||entry.players>=entry.capacity;
     const next=roomOffersNextRound(entry);
     const canEnter=!full&&(phase==='joinable'||next);
     const timing=phase!=='busy'?'':entry.roundStage==='starting'?'Раунд запускается':
      entry.roundStage==='finishing'?'Сохраняется итог':'Идёт раунд';
     const details=full?'Мест нет':next?(entry.locked?'🔒 На следующий раунд · нужен пароль':'На следующий раунд · записаться'):
      phase==='busy'?'Пока нельзя присоединиться':entry.locked?'🔒 Нужен пароль':'Открытая · войти';
     const label=[entry.mode==='timed'?'На время':entry.rules==='v2'?'Бесконечная арена':'Свободная арена',roomDirectoryRule(entry),entry.arena==='ice'?'Лёд':'Ночной биом',
      entry.players+'/'+entry.capacity,timing,canEnter?'':entry.locked?'🔒 С паролем':'Открытая',
      entry.name?'Хозяин: '+entry.host:''].filter(Boolean).join(' · ');
     if(info.textContent!==label)info.textContent=label;
     if(action.textContent!==details)action.textContent=details;
     if(action.hidden)action.hidden=false;
     const availability=full?'full':next?'next':phase==='busy'?'busy':entry.locked?'locked':'open';
     if(button.dataset.availability!==availability)button.dataset.availability=availability;
     if(!canEnter)button.setAttribute('aria-disabled','true');
     else button.removeAttribute('aria-disabled');
     cards.push(li);
     button.onclick=()=>{
      if(li.hidden||!canEnter||button.getAttribute('aria-disabled')==='true'||directoryParked||pausedForNetwork||navigator.onLine===false||joiningRoom||session)return;
      const sameLockedRoom=entry.locked&&roomNeedsPassword&&!selectedDirectoryGone&&
       friendCodeState(form.elements.room.value).code===entry.code;
      form.elements.room.value=entry.code;removeInviteParam();
      if(sameLockedRoom){
       // A player can explicitly reselect this room after it switches to
       // next-round admission. Keep only the draft for this same code.
       setRoomPasswordVisible(false);selectedDirectoryBlock='';lobbyMessage();
      }else editFriendCode();
      selectedDirectoryCode=entry.code;selectedDirectoryTitle=heading;selectedDirectoryNext=next;
      confirmListedSelection(false);
      if(entry.locked){roomNeedsPassword=true;syncArenaOption();pw.focus();return;}
      void joinRoom('regular',false,false,button);
     };
    }
    for(const [code,card] of cardsByCode){
     if(seen.has(code))continue;
     if(!partial){card.li.remove();cardsByCode.delete(code);continue;}
     // An incomplete list cannot confirm that a cached room closed. Keep
     // its label and focus, but the row cannot authorize a new join.
     markRoomCardUnconfirmed(card);
     cards.push(card.li);
    }
    const focusIndex=cards.indexOf(focusedRow);
    // Move the other rows around the focused row, not the focused DOM node
    // itself. This preserves keyboard/assistive-technology focus on reorders.
    if(focusIndex<0)placeRows(cards,list.firstChild);
    else{
     placeRows(cards.slice(0,focusIndex),list.firstChild);
     placeRows(cards.slice(focusIndex+1),focusedRow.nextSibling);
    }
    if(focusedRow&&focusIndex<0&&document.activeElement===document.body)reload.focus({preventScroll:true});
    lastRows=fingerprint;
   }
   confirmedList=!partial;
   // An unrelated bad row does not invalidate a unique, current match
   // for the selected room. Missing or conflicting rows remain blocked.
   const selectionConfirmed=rows.some(row=>row.code===selectedDirectoryCode);
   if(confirmedList||selectionConfirmed)confirmListedSelection(false);
   else if(hasListedSelection())confirmListedSelection('unconfirmed');
   applyRoomFilters();
   showLinkTarget(partial);
   // A partial reply does not prove a room vanished. It can still
   // report that its unique, valid card now has no seats or is running.
   if(selectedDirectoryCode&&!selectedDirectoryGone&&
      friendCodeState(form.elements.room.value).code===selectedDirectoryCode){
    const card=cardsByCode.get(selectedDirectoryCode);
    const row=card&&!card.unconfirmed?card.entry:null;
    const focused=document.activeElement;
    if(!row&&!partial){
     const restoreFocus=focused===pw||focused===$('room-password-toggle')||focused===$('submit');
     selectedDirectoryGone=true;selectedDirectoryBlock='';roomNeedsPassword=false;
     pw.value='';pw.removeAttribute('aria-invalid');
     syncArenaOption();lobbyMessage(selectedRoomGoneMessage,false,false,true);
     if(restoreFocus&&!document.hidden)$('clear-friend-code')?.focus({preventScroll:true});
    }else if(row){
     // A normal entry cannot silently turn into a reservation, even when
     // the current card advertises one. A new card selection is explicit.
     const next=roomOffersNextRound(row),previous=selectedDirectoryBlock;
     selectedDirectoryBlock=row.phase==='full'||row.players>=row.capacity?
      'В комнате пока нет мест. Подожди или выбери другую комнату.':
      row.phase==='joinable'||(selectedDirectoryNext&&next)?'':
      next?'Раунд уже начался. Выбери «На следующий раунд» в списке или подожди.':
      'Сейчас войти нельзя. Подожди, пока комната снова откроется.';
     if(previous!==selectedDirectoryBlock){
      syncArenaOption();
      if(selectedDirectoryBlock){
       lobbyMessage(selectedDirectoryBlock,false,false,true);
       if(focused===$('submit')&&!document.hidden){
        (pw.disabled?$('clear-friend-code'):pw)?.focus({preventScroll:true});
       }
      }else if($('lobby-status').textContent===previous)lobbyMessage();
     }
    }
   }
   const count=list.children.length;
   showEmptyOpen(!partial&&!count,{freshRows:!partial&&count>0});
   say(partial?'Часть комнат не удалось загрузить. Нажми «Обновить список».':
    !count?'Пока нет комнат в списке. При создании выбери «Открытая» или «С паролем», чтобы друзья увидели комнату.':
    manual==='button'?'Комнат в списке: '+count:'');
  }catch{
   if(revision!==gateRevision||visit!==lifecycleRevision||directoryParked)return;
   if(navigator.onLine===false)pauseDirectoryForNetwork();
   else if(!refreshAfterFetch&&hasReadTarget()&&!session){
    markDirectoryUnavailable('Не удалось загрузить список. Нажми «Обновить список».');
   }
  }
  finally{
   read.clear();directoryRead=null;fetching=false;list.removeAttribute('aria-busy');
   if(selected&&selected===selectedDirectoryCode&&checkingListedSelection==='manual')confirmListedSelection(true);
   if(refreshAfterFetch){const next=refreshAfterFetch;refreshAfterFetch=null;void refreshDirectory(next==='auto'?false:next);}
  }
 }
 requestRoomDirectoryRefresh=({refused=false}={})=>{
  if(session||gateBlocked)return;
  // A refusal is newer than our card. The password form can outlive a
  // collapsed list, so block both entry routes until a new GET confirms.
  if(refused&&hasListedSelection()){
   disableUnconfirmedRoomCards();
   confirmListedSelection(navigator.onLine===false?'offline':'unconfirmed');
  }
  if(!directory.open||document.hidden)return;
  if(fetching){refreshAfterFetch??='auto';return;}
  void refreshDirectory();
 };
 // On a short touch screen the open list may otherwise start below
 // the fold. Only a trusted, direct expansion may move the viewport.
 directorySummary?.addEventListener('click',event=>{
  if(!event.isTrusted||event.defaultPrevented||directory.open||session||joiningRoom||
     !matchMedia('(max-width:1024px) and (max-height:430px) and (orientation:landscape) and (pointer:coarse)').matches)return;
  requestAnimationFrame(()=>{
   if(!directory.open||session||joiningRoom||document.hidden||event.defaultPrevented)return;
   const box=directorySummary.getBoundingClientRect();
   const viewportBottom=(window.visualViewport?.height??window.innerHeight)+(window.visualViewport?.offsetTop??0);
   if(viewportBottom-box.bottom<144)directorySummary.scrollIntoView({block:'start',behavior:'instant'});
  });
 });
 directory.addEventListener('toggle',()=>{
  // The form can outlive a closed catalogue; its hint should not claim a
  // request is active when reopening or refreshing is still required.
  if(checkingListedSelection===true)syncArenaOption();
  if(!directory.open){if(checkingListedSelection==='manual')confirmListedSelection(true);retireDirectoryRead();clearLinkTarget();return;}
  disableUnconfirmedRoomCards();
  void refreshDirectory('open');
 });
 reload.onclick=()=>void refreshDirectory('button');
 if(accessButton)accessButton.onclick=()=>{if(gateBlocked&&!accessButton.hidden&&!session&&!joiningRoom)location.reload();};
 function resumeListedSelection(){
  if(!directory.open&&hasListedSelection()&&checkingListedSelection&&navigator.onLine!==false)
   void refreshDirectory('selection');
 }
 addEventListener('offline',pauseDirectoryForNetwork);
 addEventListener('online',()=>{
  if(!pausedForNetwork)return;
  if(checkingListedSelection==='offline')confirmListedSelection(true);
  if(directory.open)requestRoomDirectoryRefresh();
  else resumeListedSelection();
 });
 setInterval(()=>void refreshDirectory(),8000);
 function parkDirectory(){
  if(directoryParked)return;
  directoryParked=true;
  // A stale GET must not hold up the first fresh list after foregrounding.
  retireDirectoryRead();
  if(session||gateBlocked||(!directory.open&&!hasListedSelection()))return;
  // The pending password form can outlive a collapsed room list.
  disableUnconfirmedRoomCards();
  if(hasListedSelection())confirmListedSelection(navigator.onLine===false?'offline':true);
 }
 function resumeDirectory(){
  if(!directoryParked||directoryPageCached||document.hidden)return;
  directoryParked=false;
  if(!session&&!gateBlocked){
   if(directory.open)void refreshDirectory('open');
   else resumeListedSelection();
  }
 }
 document.addEventListener('visibilitychange',()=>{if(document.hidden)parkDirectory();else resumeDirectory();});
 // Back/forward cache may restore the page without a matching visibility
 // pair. An earlier in-flight response is not proof of current admission.
 addEventListener('pagehide',event=>{if(event.persisted){directoryPageCached=true;parkDirectory();}});
 addEventListener('pageshow',event=>{if(event.persisted){directoryPageCached=false;resumeDirectory();}});
}
// Only one server event is accumulated, never the entire network read or
// stream. A UTF-8 character may span reads and is decoded only at the end.
function gameEventBuffer(maxBytes=256*1024){
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let bytes=new Uint8Array(Math.min(4096,maxBytes));
 let used=0,raw=0,lineHasBytes=false,skipLf=false;
 function count(n){raw+=n;if(raw>maxBytes)throw new Error('game_event_too_large');}
 function reserve(n){
  if(n<=bytes.length)return;
  const next=new Uint8Array(Math.min(maxBytes,Math.max(n,bytes.length*2)));next.set(bytes);bytes=next;
 }
 return { *feed(chunk){
  const n=chunk.length;
  let from=0,lf=chunk.indexOf(10),cr=chunk.indexOf(13);
  while(from<n){
   if(skipLf){
    skipLf=false;
    if(lf===from){
     if(raw>0)count(1);
     lf=chunk.indexOf(10,++from);
     if(from===n)break;
    }
   }
   const end=Math.min(lf<0?n:lf,cr<0?n:cr),span=end-from;
   if(span>0){
    count(span);reserve(used+span);
    bytes.set(from===0&&end===n?chunk:chunk.subarray(from,end),used);
    used+=span;lineHasBytes=true;
   }
   if(end===n)break;
   // Each delimiter search advances independently. In a read containing
   // many events, neither search repeatedly scans the remainder.
   from=end+1;
   if(end===lf)lf=chunk.indexOf(10,from);
   else{cr=chunk.indexOf(13,from);skipLf=true;}
   if(!lineHasBytes){
    const text=used?decoder.decode(bytes.subarray(0,used)):null;
    used=raw=0;
    if(text!==null)yield text;
   }else{
    count(1);reserve(used+1);bytes[used++]=10;lineHasBytes=false;
   }
  }
 }};
}
async function connect(s){
  if(session!==s)return;
  controller=new AbortController();
  const my=controller;
  const current=()=>session===s&&controller===my;
  const watch=watchSnapshots(()=>my.abort());
  // Idle rooms intentionally do not run the arena render loop. Give their
  // controls a separate receipt-time guard without adding a frame loop.
  let idleFeedTimer=null;
  let idleFocus=null;
  const idleFeedLimit=1500;
  const idleRoom=r=>s.mode==='timed'&&!s.quick&&!s.training&&(r?.phase==='waiting'||r?.phase==='finished');
  function stopIdleFeedCheck(){clearTimeout(idleFeedTimer);idleFeedTimer=null;}
  function checkIdleFeed(){
    idleFeedTimer=null;
    const round=snapshot?.round;
    if(!current()||!online||deviceControlsUnavailable()||!idleRoom(round))return;
    const remaining=idleFeedLimit-(performance.now()-latestAt);
    if(remaining>0){idleFeedTimer=setTimeout(checkIdleFeed,Math.ceil(remaining));return;}
    // Waiting and finished snapshots can legitimately repeat the same
    // tick. The next accepted room snapshot, not an online event, unlocks.
    awaitingNetworkSnapshot=true;pendingFeedBaseline=null;
    const focused=document.activeElement;
    if(!document.hidden&&(focused===$('round-start')||focused===$('room-ready-toggle'))){
      idleFocus={button:focused,number:round.number,phase:round.phase};
      focusArena();
    }
    paintNetworkStatus();syncRoomActionButtons();paintWaitingRoster(round);
    paintStartRosterNote(round);paintRoomReady(round);paintQueuedRoundNotice(round);
  }
  function restoreIdleFocus(r){
    if(!idleFocus||deviceControlsUnavailable())return;
    const {button,number,phase}=idleFocus;idleFocus=null;
    if(r?.number===number&&r.phase===phase&&gameInputPageActive()&&document.activeElement===canvas&&
       button.isConnected&&!button.hidden&&!button.disabled)
      button.focus({preventScroll:true});
  }
  const markAccepted=(restored,frame)=>{
    // A discarded portal frame is not proof of liveness and must not consume
    // the first valid frame's restored marker or reset the retry budget.
    const checkRoomButtons=restored||(awaitingNetworkSnapshot&&navigator.onLine!==false);
    watch.seen();online=true;retryCount=0;recoveringAt=null;markBrowserSnapshot(frame);
    if(checkRoomButtons){syncRoomActionButtons();paintLinkInterruption();}
    if(idleRoom(frame.round)){
      if(idleFeedTimer===null)idleFeedTimer=setTimeout(checkIdleFeed,idleFeedLimit);
    }else if(idleFeedTimer!==null)stopIdleFeedCheck();
    if(restored){
      pose=null;state('В сети');
      // After a connection loss or page reload, do not overwrite the
      // server's last accepted steering with a stale local mouse/key aim.
      if(!frame.round||frame.round.phase==='active'){
        const own=frame.players.find(player=>player.id===s.id);
        if(own?.alive===true)angle=authoritativeAim(own,angle);
      }
    }
  };
  let pendingProof=null,postingProof=false;
  async function answerHeartbeat(){
    if(postingProof||!pendingProof||!current()||my.signal.aborted)return;
    const proof=pendingProof;pendingProof=null;postingProof=true;
    const request=scopedRequestAbort(1400,my.signal);
    try{
      const answer=await fetch(endpoint(s,'heartbeat'),{method:'POST',
        headers:{...auth(s),'Content-Type':'application/json'},body:JSON.stringify({proof}),
        signal:request.signal});
      await answer.arrayBuffer();
    }catch{/* The server closes streams that stop acknowledging. */}
    finally{request.clear();postingProof=false;if(pendingProof)void answerHeartbeat();}
  }
  try{
    const r=await fetch(endpoint(s,'stream'),{headers:auth(s),signal:my.signal,cache:'no-store'});
    if(!current())return;
    if(!r.ok||!r.body){
      if([401,404].includes(r.status)&&r.headers.get('content-type')?.includes('application/json')){
        const details=await r.json().catch(()=>null);
        if(!current())return;
        const reason=!my.signal.aborted&&streamEndReason(r.status,details?.error);
        if(reason){
          if(quickRematchFlight?.seat===s&&!await quickRecoveryCanContinue(s,current))return;
          if(reason==='access'||!retainShownFinal(terminalMessages[reason],false))
            returnToLobby(terminalMessages[reason],reason==='access');
          return;
        }
      }
      throw Error('stream_unavailable');
    }
    const reader=r.body.getReader(),events=gameEventBuffer();
    readStream: for(;;){
      const {value,done}=await reader.read();
      // A pending read can complete with already buffered bytes after the
      // watchdog aborts. Exit through reconnect, not the stale-session path.
      if(done||my.signal.aborted)break;
      // Rendering/ACKs still observe every frame; audio never catches up a
      // burst of already buffered snapshots as a burst of old cues.
      let audioFrame=null,audioRestored=false,linkAck=null;
      for(const msg of events.feed(value)){
        const lines=msg.split('\n'),event=lines.find(l=>l.startsWith('event: '))?.slice(7),data=lines.find(l=>l.startsWith('data: '))?.slice(6);
        if(!current())return;
        if(my.signal.aborted)break readStream;
        if(!data)continue;const obj=JSON.parse(data);
        if(event==='welcome'){
          // An incomplete hello must not corrupt every later input sequence.
          // Reconnect on the same seat before applying any data in this stream.
          if(obj?.id!==s.id||!Number.isSafeInteger(obj.seq)||obj.seq<0)throw Error('invalid_stream_welcome');
          frames.length=0;peerTimeline.reset();seq=Math.max(seq,obj.seq);
        }
        if(event==='heartbeat'&&typeof obj.proof==='string'){
          pendingProof=obj.proof;void answerHeartbeat();
        }
        if(event==='snapshot'){
          // Repeated buffered frames cannot restore controls or rearm the
          // stream watchdog while the game is explicitly waiting for progress.
          if(!feedFrameAdvances(pendingFeedBaseline,obj))continue;
          const restored=!online;
          const sample=setFrame(obj,restored,markAccepted);
          if(sample===false)continue;
          recordTrainingWire(obj,s);
          syncStartProblem(obj.round);
          observeQuickWait();paintHud();restoreIdleFocus(obj.round);audioFrame=obj;audioRestored||=restored;
          if(linkHint&&sample)linkAck={...sample,scope:linkScope(obj,s)};
          if(restored&&obj.players?.find(p=>p.id===s.id)?.alive===true)sendControl();
        }
      }
      if(audioFrame&&current()&&!my.signal.aborted){
        playSnapshotAudio(audioFrame,s,audioRestored);
        syncLinkQuality(audioFrame,s,linkAck,audioRestored);
      }
    }
  }catch{/* Failed or stalled request: try again while the session is retained. */}
  finally{stopIdleFeedCheck();watch.stop();my.abort();}
  if(!current())return;
  online=false;closeLeaveConfirmation();hideLiveGameCues();resetRoomReadiness();syncRoomActionButtons();clearRoomRefreshOffer();paintQueuedRoundNotice(snapshot?.round);paintWaitingRoster();paintStartRosterNote(null);paintTrainingPowers();if(snapshot?.rules==='v2')paintGameplayPowers();clearPortalVisual();parkTrainingLesson(true);paintWideChallenge(null);resetAudioFrame();resetLinkQuality();pauseQuickWait();clearGameInput();$('boost').disabled=true;queueArenaFrame();
  if(!retainShownFinal('Переподключаюсь…')){
    paintRoundDeadline(null,false);
    if(!retainSpectatorView())overlay('Связь прервалась. Переподключаюсь…');
    paintLinkInterruption(snapshot?.round);state('Нет связи');
  }
  queue?.stop();queue=queueFor(s);
  resetGameResponse();
  recoveringAt??=performance.now();
  // A successful atomic cancel closes this SSE before its HTTP ack can
  // arrive. Don't let a reconnect to the removed seat race ahead of it.
  if((quickTrainingFlight?.seat===s||quickRematchFlight?.seat===s)&&!await quickRecoveryCanContinue(s,current))return;
  const delay=retryWait(++retryCount,performance.now()-recoveringAt);
  if(delay===null){
    if(!retainShownFinal('Связь не восстановилась.',false))
      returnToLobby('Связь не восстановилась. Проверь интернет и зайди в комнату заново.');
    return;
  }
  retryTimer=setTimeout(()=>connect(s),delay);
}
// Russian round copy. Keep it in the current client asset so upgrading this
// UI does not introduce an additional required request on an older server.
const roundRu=Object.freeze({
 closing:'Последние 10 секунд',
 timedGoal:'Закончи раунд с наибольшим счётом',
 settledGoal:'Раунд завершён',
 savingGoal:'Сохраняем итог матча',
 deadlineCue:'Последние секунды раунда.',
 clockFinal:'Итоги',
 clockSaving:'Сохранение',
 clockOffline:'Раунд не на паузе. Время недоступно без связи.',
 clockUnavailable:'Время недоступно без связи',
 clockAvailable:'Оставшееся время',
 countdownOffline:'Ждём связи…',
 cancelQuick:'Отменить поиск',
 leave:'Выйти',
 quickPairing:'Соперник найден. Ждём подключения…',
 quickSearching:arena=>arena==='ice'?'Ищем соперника · Лёд…':arena==='night'?'Ищем соперника · Ночной биом…':'Ищем соперника…',
 waitingHost:'Ожидаем старта от хозяина комнаты',
 hostOffline:'У хозяина пропала связь. Ждём переподключения.',
 start:'Начать раунд',
 saving:'Сохраняем результат…',
 final:'Раунд завершён',
 tie:'Ничья за первое место',
 win:'Ты победил!',
 rematchQuick:'Найти новый матч',
 rematch:'Ещё раунд',
 spectate:'Ты выбыл · смотри до финала',
 eliminated:'Ты выбыл. Можно досмотреть раунд.',
 finalCue:'Итоги раунда',
 modeQuick:'Быстрый матч · 1 на 1',
 modeQuickBot:'Быстрый матч с ботом',
 modeTraining:'Тренировка',
 modeTimed:'На время',
 arenaIce:'Лёд',
 arenaNight:'Ночной биом',
 finishTime:'Время вышло',
 finishEliminated:'Все змейки выбыли',
 noReward:'В этом режиме наград нет',
 guestReward:'Ты вошёл в этот матч гостем. Монеты за него не начислятся. Для будущих наград войди в аккаунт, затем заново зайди в комнату или создай новую.',
 profileReward:'Если за матч предусмотрена награда, её статус появится в профиле',
 trainingGoal:'Потренируй повороты и рывок. Наград за тренировку нет.',
 inviteLink:'Скопируй ссылку вручную и отправь её другу.',
 inviteLater:'Ссылку можно отправить сейчас. Друг сможет попробовать войти после раунда.',
 inviteSettling:'Сохраняем итог. Друг сможет попробовать войти после сохранения.',
 number:n=>'Раунд '+n,countdown:n=>'Старт через '+n+'…',
 soloScore:n=>'Твой результат: '+n,place:n=>'Твоё место: '+n,sharedPlace:n=>'Твоё место: '+n+' (разделено)'
});
function roundGoal(round){
 return (round?.training??session?.training)===true&&session?.quick!==true?roundRu.trainingGoal:roundRu.timedGoal;
}
function syncInviteHelp(round){
 const panel=$('invite-fallback'),help=$('invite-fallback-help');
 if(!help||!panel||panel.hidden)return;
 const phase=round?.phase;
 const access=session?.roomAccess,listed=access==='open'||access==='password';
 const inProgress=phase==='active'||phase==='countdown'||phase==='settling';
 const text=inProgress&&listed?'Если есть место, друг сможет записаться на следующий раунд через список комнат.':
   phase==='active'||phase==='countdown'?roundRu.inviteLater:
   phase==='settling'?roundRu.inviteSettling:roundRu.inviteLink;
 const guidance=access==='password'?text+' Пароль не входит в ссылку. Передай его отдельно.':text;
 if(help.textContent!==guidance)help.textContent=guidance;
}
function paintRoundDeadline(r,closing,missing=false){
 const goal=$('round-goal');
 const hint=missing?roundRu.clockOffline:closing?roundRu.closing:
   r?.phase==='finished'?roundRu.settledGoal:r?.phase==='settling'?roundRu.savingGoal:roundGoal(r);
 if(goal&&goal.textContent!==hint)goal.textContent=hint;
 if(!closing){
  if(r?.phase!=='finished')syncFinalAnnouncement(null);
  return;
 }
 // Announce the threshold once for an accepted seat and round. The
 // visible timer can keep updating without repeating the live-region cue.
 if(!online||!session||!roundAnnouncement||!Number.isSafeInteger(r.number)||r.number<1||
    (announcedDeadline?.seat===session&&announcedDeadline.number>=r.number)||
    getComputedStyle(roundAnnouncement).getPropertyValue('--snake-round-clip').trim()!=='1')return;
 announcedDeadline={seat:session,number:r.number};
 roundAnnouncement.textContent=roundRu.deadlineCue;
}
function paintWaitingRoster(r=null){
 const panel=$('waiting-roster'),title=$('waiting-roster-title'),list=$('waiting-roster-list');
 if(!panel||!title||!list)return; // A current script can still serve old markup.
 const show=online&&r?.phase==='waiting'&&session&&!session.quick&&!session.wideTraining&&Array.isArray(snapshot?.players);
 const hostStatus=$('room-host-connection'),accessStatus=$('room-access-status');
 if(accessStatus){
  const access=show&&!session.training?session.roomAccess:null;
  const text=access==='open'?'Открытая · видна в списке комнат':
   access==='password'?'Видна в списке · нужен пароль комнаты':
   access==='code'?'Скрыта из списка · вход по коду или ссылке':'';
  if(accessStatus.hidden!==!text)accessStatus.hidden=!text;
  if(accessStatus.textContent!==text)accessStatus.textContent=text;
 }
 const confirmed=!deviceControlsUnavailable();
 const cue=show&&confirmed&&session.mode==='timed'&&!session.training&&r.host!==session.id&&
   r.lobby?.hostDisconnected===true?roundRu.hostOffline:'';
 if(hostStatus&&hostStatus.textContent!==cue)hostStatus.textContent=cue;
 if(!show){
  if(panel.hidden)return;
  panel.hidden=true;title.textContent='';list.dataset.rows='';list.replaceChildren();
  return;
 }
 // These are admitted room members, not a claim that every link is live.
 const lobbyIds=key=>Array.isArray(r.lobby?.[key])?r.lobby[key]:[];
 const connecting=lobbyIds('connecting'),disconnected=lobbyIds('disconnected'),ready=lobbyIds('ready');
 const rows=snapshot.players.filter(p=>!p.bot).map(p=>{
  const link=!confirmed?'':disconnected.includes(p.id)?'Нет связи':connecting.includes(p.id)?'Подключается':'';
  return {name:p.nick,own:p.id===session.id,host:p.id===r.host,ready:!link&&ready.includes(p.id),link};
 });
 const key=JSON.stringify([confirmed,rows]);
 if(list.dataset.rows!==key){
  list.dataset.rows=key;
  title.textContent=confirmed?'В комнате: '+rows.length:'Последний состав: '+rows.length+' · связь не подтверждена';
  list.replaceChildren(...rows.map(row=>{
   const line=document.createElement('li'),name=document.createElement('span');
   line.dataset.seatState=!confirmed?'unconfirmed':row.link?'link':session.training?'neutral':row.ready?'ready':'waiting';
   name.className='waiting-roster-name';name.textContent=name.title=row.name;
   line.append(name);
   if(row.own||row.host){
    const tag=document.createElement('span');tag.className='waiting-roster-label';
    tag.textContent=row.own&&row.host?'Ты · хозяин':row.own?'Ты':'Хозяин';
    line.append(tag);
   }
   if(row.link){
    const link=document.createElement('span');link.className='waiting-roster-link';link.textContent=row.link;line.append(link);
   }
   if(confirmed&&!session.training){
    const tag=document.createElement('span');tag.className='waiting-roster-ready';
    tag.textContent=row.ready?'Готов':'Не готов';line.append(tag);
   }
   return line;
  }));
 }
 if(panel.hidden)panel.hidden=false;
}
const readiness=$('room-ready-toggle'),readyStatus=$('room-ready-status'),readyPanel=$('room-ready-controls');
let readyFlight=null,readyPendingAck=null,readyProblem=null;
function resetRoomReadiness(){
 readyFlight=null;readyPendingAck=null;readyProblem=null;paintRoomReady(null);
}
function canSetReady(r){
 return Boolean(online&&!deviceControlsUnavailable()&&session?.mode==='timed'&&!session.quick&&!session.training&&
  (r?.phase==='waiting'||r?.phase==='finished'));
}
function readyActionPending(r){
 return Boolean(readyFlight?.seat===session&&readyFlight?.round===r?.number)||
  Boolean(readyPendingAck?.seat===session);
}
function paintRoomReady(r){
 if(!readiness||!readyStatus||!readyPanel)return;
 const show=canSetReady(r),wasFocused=document.activeElement===readiness;
 if(readyPendingAck){
  const confirmed=(r?.lobby?.ready?.includes(session?.id)===true)===readyPendingAck.ready;
  if(!show||readyPendingAck.seat!==session||readyPendingAck.round!==r?.number||confirmed)readyPendingAck=null;
  else if(performance.now()>=readyPendingAck.until){
   // A successful HTTP request did not change the authoritative roster yet.
   // Offer another explicit attempt without changing or replaying the state.
   readyProblem=readyPendingAck;readyPendingAck=null;
  }
 }
 if(readyPanel.hidden!==!show)readyPanel.hidden=!show;
 // Disable interaction while the command is pending without ejecting
 // keyboard focus from an otherwise available control.
 if(readiness.disabled!==!show)readiness.disabled=!show;
 if(!show){if(wasFocused)focusArena();return;}
 const pending=readyActionPending(r),disabledText=String(pending);
 if(readiness.getAttribute?.('aria-disabled')!==disabledText)readiness.setAttribute('aria-disabled',disabledText);
 if(readyProblem&&(readyProblem.seat!==session||readyProblem.round!==r.number||
    (r.lobby?.ready?.includes(session.id)===true)===readyProblem.ready))readyProblem=null;
 const ids=r.lobby?.ready??[],pressedText=String(ids.includes(session.id));
 if(readiness.getAttribute?.('aria-pressed')!==pressedText)readiness.setAttribute('aria-pressed',pressedText);
 const players=(snapshot?.players??[]).filter(p=>!p.bot);
 const readyPlayers=players.filter(p=>ids.includes(p.id));
 // On results, keep the actionable next-round status short even with
 // eight long names. The just-finished standings remain a separate list.
 const roster=$('waiting-roster'),showTotal=roster?.hidden===false&&readyPlayers.length>2;
 const total=readyPlayers.length+' из '+players.length;
 const text=readyProblem?'Не удалось подтвердить готовность. Попробуй ещё раз.':
  pending?'Подтверждаю готовность…':r.phase==='finished'?'К новому раунду готовы: '+total:
  showTotal?'Готовы: '+total:readyPlayers.length?'Готовы: '+readyPlayers.map(p=>p.nick).join(', '):
  'Пока никто не отметил готовность.';
 if(readyStatus.textContent!==text)readyStatus.textContent=text;
}
if(readiness)readiness.onclick=async()=>{
 const r=snapshot?.round;
 if(!canSetReady(r)||readiness.disabled||readyActionPending(r))return;
 const seat=session,number=r.number,ready=r.lobby?.ready?.includes(seat.id)!==true;
 const attempt={seat,round:number,ready};readyProblem=null;readyFlight=attempt;paintRoomReady(r);
 try{
  const response=await fetch(endpoint(seat,'ready'),{method:'POST',
   headers:{...auth(seat),'Content-Type':'application/json'},redirect:'error',
   signal:requestTimeoutSignal(2400),body:JSON.stringify({round:number,ready})});
  if(readyFlight!==attempt||session!==seat)return;
  if(response.ok&&snapshot?.round?.number===number)
   readyPendingAck={seat,round:number,ready,until:performance.now()+2000};
  else if(session===seat&&canSetReady(snapshot?.round))readyProblem=attempt;
 }catch{if(readyFlight===attempt&&session===seat&&canSetReady(snapshot?.round))readyProblem=attempt;}
 finally{if(readyFlight===attempt){readyFlight=null;paintRoomReady(snapshot?.round);}}
};
function defeatLabel(own,v2=false){
 if(!own||own.alive!==false)return '';
 if(v2&&typeof own.defeatedBy==='string')return 'Тебя поймал: '+own.defeatedBy;
 return own.defeat==='wall'?'Столкновение со стеной':own.defeat==='snake'?'Столкновение со змеёй':'';
}
let spectateView=null;
function paintSpectatorScore(score=null){
 const node=$('spectator-score');
 if(!node)return; // Older cached markup still shows the camera.
 const text=Number.isSafeInteger(score)&&score>=0?
  'Счёт змейки: '+score+(snapshot?.rules==='v2'?' оч.':' ед.'):'';
 if(node.hidden!==!text)node.hidden=!text;
 if(node.textContent!==text)node.textContent=text;
}
function paintSpectator(target){
 const reason=defeatLabel(snapshot?.players.find(p=>p.id===session?.id),snapshot?.rules==='v2');
 const other=target&&motion.nextSpectator?.(snapshot?.players,target.id);
 const pending=!online||deviceControlsUnavailable();
 paintSpectatorScore(pending?null:target?.score);
 overlay(reason?reason+' · смотри до финала':roundRu.spectate,false,'',[],'','',false,false,false,
  {nick:target?.nick,canSwitch:Boolean(other),pending});
}
function retainSpectatorView(){
 const r=snapshot?.round,watch=spectateView;
 if(!session||watch?.seat!==session||r?.phase!=='active'||r.number!==watch.round||
    snapshot.players.find(p=>p.id===session.id)?.alive!==false)return false;
 paintSpectator(snapshot.players.find(p=>p.id===watch.id));
 return true;
}
function cycleSpectatorView(previous=false){
 const r=snapshot?.round,watch=spectateView;
 if(!session||!watch||watch.seat!==session||!online||!gameInputPageActive()||r?.phase!=='active'||
    r.number!==watch.round||snapshot.players.find(p=>p.id===session.id)?.alive!==false||
    $('spectator-next').hidden)return false;
 const target=(previous?motion.previousSpectator:motion.nextSpectator)?.(snapshot.players,watch.id);
 if(!target)return false;
 watch.id=target.id;paintSpectator(target);
 return true;
}
$('spectator-next')?.addEventListener?.('click',()=>cycleSpectatorView());
$('spectator-prev')?.addEventListener?.('click',()=>cycleSpectatorView(true));
function paintRoundClock(r,secs=Math.max(0,Math.ceil(r?.leftMs/1000))){
 const bar=$('round-bar');if(bar.hidden!==!r)bar.hidden=!r;
 const running=r?.phase==='active'||r?.phase==='countdown';
 // A browser-online event alone is not proof of a new server frame.
 const missing=running&&(!online||deviceControlsUnavailable());
 const closing=!missing&&r?.phase==='active'&&secs<=10;
 paintRoundDeadline(r,closing,missing);
 if(!r)return false;
 const time=missing?'—':r.phase==='active'?Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0'):
   r.phase==='finished'?roundRu.clockFinal:r.phase==='settling'?roundRu.clockSaving:roundRu.number(r.number||1);
 const clock=$('round-clock'),label=missing?roundRu.clockUnavailable:
   r.phase==='active'?roundRu.clockAvailable:'';
 if(clock.textContent!==time)clock.textContent=time;
 syncClockSemantics(clock,label);
 if(bar.classList.contains('closing')!==closing)bar.classList.toggle('closing',closing);
 return missing;
}
function hidePracticeBest(){
 if(practiceBestNote&&!practiceBestNote.hidden)practiceBestNote.hidden=true;
}
function paintPracticeBest(r,arena){
 if(!practiceBestNote||r?.phase!=='finished'||!motion.trainingScoreForFinal||!motion.mergeTrainingBest){
  hidePracticeBest();return;
 }
 const score=motion.trainingScoreForFinal(r,session,arena);
 if(score===null){hidePracticeBest();return;}
 if(practiceBestShown?.seat!==session||practiceBestShown.round!==r.number){
  const stored=motion.mergeTrainingBest(null,readLocalSetting(practiceBestKey));
  practiceBestMemory=motion.mergeTrainingBest(practiceBestMemory,stored);
  const previous=practiceBestMemory[arena]??0,isNew=score>previous;
  if(isNew)practiceBestMemory[arena]=score;
  if((practiceBestMemory.night??0)>(stored.night??0)||(practiceBestMemory.ice??0)>(stored.ice??0))
   saveLocalSetting(practiceBestKey,practiceBestMemory);
  const best=practiceBestMemory[arena]??0;
  const temporary=preferenceStorageIssues.has(practiceBestKey+':read')||preferenceStorageIssues.has(practiceBestKey+':write');
  const label=arena==='ice'?'Лёд':'Ночной биом';
  const suffix=' · '+label+(temporary?' (в этой вкладке)':'');
  const text=best?(isNew?'Новый личный рекорд: ':'Личный рекорд: ')+best+' ед.'+suffix:
   'Личный рекорд появится после первого огонька · '+label;
  practiceBestShown={seat:session,round:r.number,text,isNew};
 }
 const {text,isNew}=practiceBestShown;
 if(practiceBestNote.textContent!==text)practiceBestNote.textContent=text;
 practiceBestNote.toggleAttribute('data-new',isNew);
 if(practiceBestNote.hidden)practiceBestNote.hidden=false;
}
function paintStartRosterNote(r){
 const note=$('round-start-roster-note');
 if(!note)return; // Older cached HTML may not have the hint.
 const n=r?.lobby?.startSeats;
 let text='';
 if(session&&online&&!deviceControlsUnavailable()&&session.mode==='timed'&&!session.quick&&!session.training&&!r?.training&&
    r?.host===session.id&&(r.phase==='waiting'||r.phase==='finished')&&
    Number.isSafeInteger(n)&&n>=1){
  const total=snapshot?.players.filter(p=>!p.bot).length;
  if(Number.isSafeInteger(total)&&total>=n)
   text='Подключены: '+n+' из '+total+'.'+(total>n?' Остальные не начнут этот раунд.':'');
 }
 if(note.textContent!==text)note.textContent=text;
 if(note.hidden!==!text)note.hidden=!text;
}
function authoritativeAim(player,fallback){
 if(Number.isFinite(player?.turn)&&Math.abs(player.turn)<=Math.PI)return player.turn;
 const heading=player?.heading;
 return Number.isFinite(heading)?Math.atan2(Math.sin(heading),Math.cos(heading)):fallback;
}
function paintQueuedRoundNotice(r=null){
 const queued=r?.lobby?.queued?.includes(session?.id)===true;
 const notice=$('queued-next-round');
 if(!notice)return queued;
 const cue=!queued?'':!online||deviceControlsUnavailable()?'Проверим место после восстановления связи.':
  r.phase!=='finished'?'Место за тобой. Ты подключишься, когда начнётся следующий раунд.':
  r.host===session?.id?'Теперь ты хозяин комнаты. Можешь начать следующий раунд.':
  r.lobby?.hostDisconnected===true?'Место за тобой. '+roundRu.hostOffline:
  'Место за тобой. Ждём, пока хозяин запустит новый раунд.';
 if(notice.hidden!==!queued)notice.hidden=!queued;
 if(notice.textContent!==cue)notice.textContent=cue;
 return queued;
}
function paintRound(r,own){
 paintStartRosterNote(r);
 paintPracticeBest(r,snapshot?.arena);
 syncInviteHelp(r);
 syncLeaveConfirmation(r);
 syncRoomRefreshOffer(r);
 paintWaitingRoster(r);
 paintRoomReady(r);
 const queued=paintQueuedRoundNotice(r);
 const queuedHost=queued&&r?.phase==='finished'&&r.host===session?.id;
 const waitingForHost=r?.phase==='finished'&&r.host!==session?.id&&r.lobby?.hostDisconnected===true;
 if(queued||r?.phase!=='active'||own.alive)spectateView=null;
 const secs=Math.max(0,Math.ceil(r?.leftMs/1000));
 const missing=paintRoundClock(r,secs);
 if(!r)return false;
 const blocked=r.phase!=='active'||!own.alive||deviceControlsUnavailable();
 paintGameplayBoost(own,blocked);
 if(blocked&&boosting)clearGameInput();
 const track=r.number+':'+r.phase;
 if(track!==paintedRound){
  const enteringRound=!queued&&online&&!document.hidden&&own.alive&&
    (r.phase==='countdown'||r.phase==='active')&&/:(waiting|finished)$/.test(paintedRound??'');
  paintedRound=track;
  // Leaving the waiting/results screen should not carry a scrolled mobile
  // position into live play. Do this once, not on subsequent game frames.
  if(enteringRound)revealCompactArenaTop();
  if(r.phase==='active'){pose=null;if(own.alive){angle=authoritativeAim(own,angle);sendControl();}}
  else {pose=null;clearGameInput();}
 }
 if(!online)return true;
 const launch=r.host===session.id&&!session.quick;
 if(queued){
  if(deviceControlsUnavailable())overlay('Очередь пока не подтверждена');
  else overlay('Ты в очереди на следующий раунд',false,queuedHost?roundRu.start:'');
  return true;
 }
 const opponents=r.phase==='finished'?r.ranking:snapshot?.players;
 const withBot=session.quick===true&&!session.training&&!r.training&&r.phase!=='waiting'&&
  Array.isArray(opponents)&&opponents.some(p=>p?.id!==own.id&&p?.bot===true);
 if(session.quick){
  $('leave').textContent=r.phase==='waiting'?roundRu.cancelQuick:roundRu.leave;
  const tag=$('quick-tag'),text=withBot?'Соперник — бот · без наград':'Без рейтинга и наград';
  if(tag){
   if(tag.textContent!==text)tag.textContent=text;
   if(withBot&&tag.dataset.botOpponent!=='')tag.dataset.botOpponent='';
   else if(!withBot&&tag.dataset.botOpponent!==undefined)delete tag.dataset.botOpponent;
  }
 }
 if(r.phase==='waiting'){
  if(session.quick){
   const paired=Array.isArray(snapshot?.players)&&snapshot.players.some(p=>p&&p.id!==own.id&&!p.bot);
   overlay(paired?roundRu.quickPairing:roundRu.quickSearching(session.arena));
  }else overlay(launch?roundGoal(r):roundRu.waitingHost,false,launch?roundRu.start:'');
 }
 else if(r.phase==='countdown'){
  overlay(missing?roundRu.countdownOffline:withBot?'Соперник — бот · '+roundRu.countdown(secs):roundRu.countdown(secs));
 }
 else if(r.phase==='settling')overlay(roundRu.saving,false,'',[],'','',false,true);
 else if(r.phase==='finished'){
  const player=r.ranking.find(p=>p.id===session.id);
  const shared=player&&r.ranking.some(p=>p.id!==player.id&&p.rank===player.rank&&p.score===player.score);
  const title=!player?roundRu.final:r.ranking.length===1?roundRu.soloScore(player.score):
   player.rank===1?(r.ranking.filter(p=>p.rank===1).length>1?roundRu.tie:roundRu.win):
   shared&&session.mode==='timed'&&!session.quick&&!session.training&&!r.training?
    roundRu.sharedPlace(player.rank):roundRu.place(player.rank);
  const context=[roundResultContext(r),player?defeatLabel(own,snapshot?.rules==='v2'):''].filter(Boolean).join(' · '),note=roundRewardNote(r);
  const rewardMode=Boolean(note&&session.mode==='timed'&&!session.quick&&!session.training&&!r.training);
  const rewardProfile=rewardMode&&session.guestEntry!==true;
  const guestOffer=rewardMode&&session.guestEntry===true;
  const repeatLesson=session.training===true&&$('training-lesson-recap')?.dataset?.replay===String(r.number);
  const repeatChallenge=session.wideTraining===true&&$('wide-challenge-recap')?.dataset?.replay===String(r.number);
  const replay=session.quick?'Начнётся новый поиск. Соперник может быть другим.':
   session.mode==='timed'&&!session.training&&!r.training?(launch?'Новый раунд пройдёт в этой же комнате.':waitingForHost?roundRu.hostOffline:'Следующий раунд запускает хозяин комнаты.'):'';
  overlay(title,false,session.quick?roundRu.rematchQuick:launch?(repeatChallenge?'Повторить задание':repeatLesson?'Повторить урок':roundRu.rematch):'',r.ranking,context,note,rewardProfile,false,guestOffer,null,replay);
  if(r.ranking.length){
   shownFinal={seat:session,number:r.number,title,ranking:r.ranking,context,note,rewardProfile,guestOffer,replay};
   syncFinalAnnouncement(r,title,context,note,ownFinalScore(player,r.ranking,snapshot?.rules==='v2'));
  }else syncFinalAnnouncement(null);
 } else if(own.alive)overlay();
 else if(r.phase==='active'){
  // Resolve only against the accepted roster and never transfer controls.
  const sameView=spectateView?.seat===session&&spectateView.round===r.number;
  if(!sameView)clearGameInput();
  const target=motion.pickSpectator?.(snapshot?.players,sameView?spectateView.id:null);
  spectateView={seat:session,round:r.number,id:target?.id??null};
  paintSpectator(target);
 }else overlay(roundRu.eliminated);
 return true;
}
function syncFinalAnnouncement(r,title,context,note,personalScore){
 if(!roundAnnouncement)return; // A current script can still serve an old document.
 if(!r){
  if(roundAnnouncement.textContent)roundAnnouncement.textContent='';
  return;
 }
 if(!session||r.phase!=='finished'||!r.ranking?.length||!Number.isSafeInteger(r.number)||r.number<1)return;
 // A reconnect/EOF can repaint an existing final. It must not be announced
 // again, and the next match's countdown must not use this region.
 if(announcedFinal?.seat===session&&announcedFinal.number>=r.number)return;
 // New HTML/client with an old stylesheet must not show a second result
 // on screen. The ordinary visible results stay usable in that mix.
 if(getComputedStyle(roundAnnouncement).getPropertyValue('--snake-round-clip').trim()!=='1')return;
 announcedFinal={seat:session,number:r.number};
 roundAnnouncement.textContent=[roundRu.finalCue,title,personalScore,context,note].filter(Boolean).join('. ').replace(/\.{2,}/g,'.');
}
function finalScoreMargin(r){
 if(session?.mode!=='timed'||r.phase!=='finished'||!['time','eliminated'].includes(r.cause)||
    r.lobby?.queued?.includes(session.id))return '';
 const flags=[session.quick,session.training,r.training];
 if(flags.some(flag=>flag!==undefined&&typeof flag!=='boolean')||session.training||r.training)return '';
 const rows=r.ranking;
 // Snapshot players can leave after the finish. Use only the frozen human ranking.
 if(rows.length<2||rows.some(p=>!p||!p.id||(p.bot!==undefined&&p.bot!==false)||
    !Number.isSafeInteger(p.score)||p.score<0||!Number.isSafeInteger(p.rank)||p.rank<1||p.rank>rows.length)||
    new Set(rows.map(p=>p.id)).size!==rows.length)return '';
 const own=rows.find(p=>p.id===session.id),leaders=rows.filter(p=>p.rank===1);
 if(!own||!leaders.length)return '';
 const best=leaders[0].score;
 if(rows.some(p=>p.rank===1?p.score!==best:p.score>=best))return '';
 const unit=snapshot?.rules==='v2'?' оч.':' ед.';
 if(own.rank!==1)return 'До равенства с лидером: '+(best-own.score)+unit;
 if(leaders.length>1)return 'У лидеров по '+best+unit;
 const runnerUp=Math.max(...rows.filter(p=>p.rank===2).map(p=>p.score));
 if(!Number.isFinite(runnerUp)||rows.some(p=>p.rank>2&&p.score>=runnerUp))return '';
 return 'Отрыв: '+(best-runnerUp)+unit;
}
function roundResultContext(r){
 const training=r.training??session?.training,quick=session?.quick;
 const notQuick=quick===false||quick===undefined,notTraining=training===false||training===undefined;
 const withBot=r.phase==='finished'&&Array.isArray(r.ranking)&&r.ranking.some(p=>p?.id!==session?.id&&p?.bot===true);
 const mode=quick===true&&notTraining?(withBot?roundRu.modeQuickBot:roundRu.modeQuick):
  training===true&&notQuick?roundRu.modeTraining:notQuick&&notTraining&&session?.mode==='timed'?roundRu.modeTimed:'';
 const arena=snapshot?.arena??session?.arena;
 const place=arena==='ice'?roundRu.arenaIce:arena==='night'?roundRu.arenaNight:'';
 const cause=r.cause==='time'?roundRu.finishTime:r.cause==='eliminated'?roundRu.finishEliminated:'';
 return [mode,place,cause,finalScoreMargin(r)].filter(Boolean).join(' · ');
}
function roundRewardNote(r){
 // A persisted final does not prove a payout. Use mode flags only, and if
 // copies of the training flag disagree (or are entirely absent), say nothing.
 if(session?.mode!=='timed'||r.phase!=='finished'||!['time','eliminated'].includes(r.cause))return '';
 const {quick,training:seatTraining}=session,{training:roundTraining}=r;
 if([quick,seatTraining,roundTraining].some(flag=>flag!==undefined&&typeof flag!=='boolean')||
    (seatTraining!==undefined&&roundTraining!==undefined&&seatTraining!==roundTraining))return '';
 const training=roundTraining??seatTraining;
 if(training===undefined||(quick===true&&training))return '';
 return quick===true||training?roundRu.noReward:
  session.guestEntry===true?roundRu.guestReward:
  roundRu.profileReward;
}
function scoreboardRows(players,seatId,showPlace,queued,v2=false,endless=false){
 // Reservations occupy room seats but are not current-round competitors.
 const leaders=(queued?.length?players.filter(p=>!queued.includes(p.id)):players.slice()).sort((a,b)=>b.score-a.score);
 const own=leaders.find(p=>p.id===seatId);
 // Eight human seats plus the two training bots at most. Keep self first
 // even in a legacy frame with extra records, and keep the list scrollable.
 if(endless)return leaders.filter(p=>p.alive).slice(0,5).map(p=>({
  own:p.id===seatId,text:(p.id===seatId?'Ты':p.nick+(p.bot?' [бот]':''))+': '+p.score+gameplayKills(p)
 }));
 const peers=leaders.filter(p=>p.id!==seatId).slice(0,own?9:10);
 const rows=peers.map(p=>({own:false,text:p.nick+(p.bot?' [бот]':'')+': '+p.score+(v2?gameplayKills(p):'')}));
 if(own){
  // Live place is provisional, but ties follow the real final's convention.
  const place=showPlace?' · №'+liveRoundPlace(leaders,own):'';
  rows.unshift({own:true,text:'Ты: '+own.score+place+(v2?gameplayKills(own):'')});
 }
 return rows;
}
function liveRoundPlace(players,own,queued){
 let place=1;
 for(const p of players)if(p.score>own.score&&!queued?.includes(p.id))place++;
 return place;
}
function liveMatchChase(players,own,queued,v2=false){
 if(!own?.alive||own.bot||!Number.isSafeInteger(own.score)||own.score<0||queued?.includes(own.id))return '';
 let next=Infinity,tied=false,count=0;
 for(const peer of players){
  if(peer.id===own.id||peer.bot||queued?.includes(peer.id)||!Number.isSafeInteger(peer.score)||peer.score<0)continue;
  count++;
  if(peer.score>own.score)next=Math.min(next,peer.score);
  else if(peer.score===own.score)tied=true;
 }
 if(!count)return '';
 if(Number.isFinite(next)){
  // Matching a score only ties that place. To move ahead, show one more.
  const overtake=next-own.score+1;
  return Number.isSafeInteger(overtake)?'До обгона: '+overtake+(v2?' оч.':' ед.') : '';
 }
 // The live table only covers seats in this snapshot. Locked final
 // participants can outlive a disconnected seat.
 return tied?'Делишь лидерство на табло':'Лидер на табло';
}
function paintRoundLiveSummary(own=null,queued){
 const node=$('round-live-summary');
 if(!node)return; // Older cached markup still has the regular scoreboard.
 if(!own){if(!node.hidden)node.hidden=true;return;}
 const score=$('round-live-score'),place=$('round-live-place');
 const scoreText=String(own.score),placeText='№'+liveRoundPlace(snapshot.players,own,queued);
 if(score.textContent!==scoreText)score.textContent=scoreText;
 if(place.textContent!==placeText)place.textContent=placeText;
 if(node.hidden)node.hidden=false;
}
let parkedScoreCue=null;
function hideLiveGameCues(){
 hideGameplayFeed();
 paintRoundLiveSummary();
 const boostNote=$('boost-effect-note');
 if(boostNote&&!boostNote.hidden){
  boostNote.hidden=true;boostNote.textContent='';
  $('boost').textContent='Рывок';
 }
 const cue=$('scores')?.querySelector?.('.score-chase');
 if(cue){cue.hidden=true;parkedScoreCue=cue;}
}
const scoreboardContent=new WeakMap();
function updateScoreboardContent(node,players,seatId,active,chase,queued,v2=false,endless=false){
  const before=scoreboardContent.get(node),queue=queued??[];
  if(before?.seatId===seatId&&before.active===active&&before.chase===chase&&before.v2===v2&&before.endless===endless&&
     before.queue.length===queue.length&&queue.every((id,i)=>id===before.queue[i])&&
     before.players.length===players.length&&players.every((p,i)=>{
       const q=before.players[i];
       return p.id===q.id&&p.nick===q.nick&&p.score===q.score&&Boolean(p.bot)===q.bot&&(!v2||p.kills===q.kills)&&(!endless||p.alive===q.alive);
     }))return false;
  scoreboardContent.set(node,{seatId,active,chase,v2,endless,queue:[...queue],
    players:players.map(({id,nick,score,bot,kills,alive})=>({id,nick,score,bot:Boolean(bot),kills,alive}))});
  return true;
}
function paintGameplayBoost(player,blocked){
 const ctrl=$('boost'),v2=snapshot?.rules==='v2';
 const noMass=v2&&!blocked&&!gameplayBoost(snapshot,player,true);
 const autoSpeed=v2&&!blocked&&gameInputPageActive()&&Number.isSafeInteger(player?.speedMs)&&player.speedMs>0;
 const disabled=blocked||noMass,label=autoSpeed?'Скорость ⚡':noMass?'Нужна масса':'Рывок';
 const hint=autoSpeed?'Бонус ускоряет сам, рывок не нужен.':noMass&&gameInputPageActive()?'Собери еду, чтобы снова использовать рывок.':'';
 const cue=$('boost-effect-note');
 if(cue){
  if(cue.textContent!==hint)cue.textContent=hint;
  if(cue.hidden!==!hint)cue.hidden=!hint;
 }
 // Disabling a focused native button drops keyboard focus in some
 // engines. Keep a live player on the arena, never steal another focus.
 if(noMass&&!ctrl.disabled&&!document.hidden&&document.activeElement===ctrl)
  canvas.focus({preventScroll:true});
 if(ctrl.disabled!==disabled)ctrl.disabled=disabled;
 if(ctrl.textContent!==label)ctrl.textContent=label;
 if(noMass&&boosting){
  boostKeys.clear();
  const id=boostPointer;boostPointer=null;setBoost(false);
  try{if(id!==null&&ctrl.hasPointerCapture?.(id))ctrl.releasePointerCapture(id);}catch{/* Already released. */}
 }
}
function paintHud(){
  if(!snapshot||!session)return;
  const own=snapshot.players.find(p=>p.id===session.id);if(!own){paintRoundLiveSummary();return;}
  noteRespawnSnapshot(own);
  if(snapshot.rules==='v2'){paintGameplayFeed(snapshot,performance.now());paintGameplayPowers(snapshot,own);}
  const queued=snapshot.round?.lobby?.queued,waiting=queued?.includes(own.id)===true;
  // Unchanged values need no DOM writes on the snapshot clock.
  const score=$('score'),scoreText=waiting?'—':String(own.score);
  if(score.textContent!==scoreText)score.textContent=scoreText;
  const v2=snapshot.rules==='v2',endless=v2&&!snapshot.round,kills=$('gameplay-kills');
  if(endless)observeEndlessBest(snapshot,session,own);
  const unit=$('score-unit'),unitText=v2?'оч.':'еда';
  if(unit&&unit.textContent!==unitText)unit.textContent=unitText;
  const killText=v2&&!waiting?gameplayKills(own).trim():'';
  if(kills){if(kills.hidden!==!killText)kills.hidden=!killText;if(kills.textContent!==killText)kills.textContent=killText;}
  const activeSkin=skinFor(own.skin),skinLabel=$('player-skin');
  if(skinLabel.hidden!==!activeSkin)skinLabel.hidden=!activeSkin;
  const label=activeSkin?'Облик: '+activeSkin.name:'';
  if(skinLabel.textContent!==label)skinLabel.textContent=label;
  if(!paintRound(snapshot.round,own)&&online){
   paintGameplayBoost(own,!own.alive||deviceControlsUnavailable());
   if(own.alive)overlay();else{
    clearGameInput();
    overlay(own.spawnPending===true?'Нет свободного места для появления. Попробуй ещё раз.':
      defeatLabel(own,snapshot.rules==='v2')||'Змейка выбыла',true,'',[],'','',false,false,false,null,'',
      endless?endlessDefeatStats(snapshot,session,own):null);
   }
  }
  const active=snapshot.round?.phase==='active';
  const chasing=Boolean(active&&online&&gameInputPageActive()&&session.mode==='timed'&&
    !session.training&&!snapshot.round.training&&own.alive);
  const showSummary=chasing&&!session.quick&&!waiting;
  paintRoundLiveSummary(showSummary?own:null,queued);
  const scores=$('scores');
  if(chasing&&parkedScoreCue){
   if(scores.contains(parkedScoreCue))parkedScoreCue.hidden=false;
   parkedScoreCue=null;
  }
  const scoreLabel=endless?'Пять лидеров арены':waiting?'Счёт игроков в текущем раунде':'Твой счёт и соперники';
  if(scores.getAttribute?.('aria-label')!==scoreLabel)scores.setAttribute?.('aria-label',scoreLabel);
  // Position-only snapshots do not change the scoreboard. Preserve server
  // roster order on ties and recompute for score, seat or phase changes.
  if(!updateScoreboardContent(scores,snapshot.players,session.id,active,chasing,queued,v2,endless))return;
  const rows=scoreboardRows(snapshot.players,session.id,active,queued,v2,endless);
  const chase=chasing?liveMatchChase(snapshot.players,own,queued,v2):'';
  const key=JSON.stringify([rows,chase]);
  if(scores.dataset.rows!==key){
    scores.dataset.rows=key;
    // Scores update frequently, but the visible rank slots rarely change.
    // Keep those rows and their scroll anchor instead of replacing the list.
    const paintScoreRow=(el,row)=>{
      const hint=row.own?chase:'';
      if(hint){
        let number=el.firstElementChild,detail=el.lastElementChild;
        if(!number||number===detail){
          number=document.createElement('span');detail=document.createElement('small');
          detail.className='score-chase';el.replaceChildren(number,detail);
        }
        if(number.textContent!==row.text)number.textContent=row.text;
        if(detail.textContent!==hint)detail.textContent=hint;
      }else if(el.textContent!==row.text)el.textContent=row.text;
      const style=row.own?'score-own':'';
      if(el.className!==style)el.className=style;
      return el;
    };
    const resized=scores.children.length!==rows.length;
    const scrollBefore=resized?scores.scrollTop:0;
    for(let i=0;i<rows.length;i++){
      const slot=scores.children[i];
      if(slot)paintScoreRow(slot,rows[i]);
      else scores.append(paintScoreRow(document.createElement('li'),rows[i]));
    }
    while(scores.children.length>rows.length)scores.lastElementChild.remove();
    // A seat arriving/leaving must not throw a scrolled reader to the top.
    // The browser clamps the old position if the available range shrank.
    if(resized&&scrollBefore>0)scores.scrollTop=scrollBefore;
  }
}
function drawOwn(p,now,dt,connected){
  if(!p?.alive||!roundPlaying()){pose=null;return p;}
  if(connected){
        if(portalSnapPending){
          portalSnapPending=false;
          pose={x:p.x,y:p.y,heading:p.heading,spin:p.spin??0};
          return pose;
        }
        const age=Math.max(0,now-latestAt);
        const lookAhead=Math.min(75,(responseMs??30)*.42);
        const remaining=Math.max(0,150-age);
        const target=predictPose(p,Number.isFinite(p.turn)?p.turn:angle,gameplayBoost(snapshot,p,p.boost),(age+lookAhead)/1000,snapshot.world,session.arena);
        if(!pose||Math.hypot(pose.x-p.x,pose.y-p.y)>60)pose={...target};
        else {
          pose=advanceLocal(pose,angle,gameplayBoost(snapshot,p,boosting),Math.min(dt,remaining)/1000,snapshot.world,session.arena);
          const correction=1-Math.exp(-dt/(p.ack<seq?190:95));
          pose.x+=(target.x-pose.x)*correction;pose.y+=(target.y-pose.y)*correction;
          if(session.arena==='ice'&&p.ack>=seq){
            const drift=target.heading-pose.heading;
            pose.heading+=Math.atan2(Math.sin(drift),Math.cos(drift))*correction;
            pose.spin+=(target.spin-pose.spin)*correction;
          }
        }
        return pose;
  }
  pose=null;return p;
}
function minimap(view,focus,wide,show,gates=null,magnet=null,shield=null,guideTarget=null,watching=false,endlessBonuses=null,focusLabel=null,arena='night',boostHead=null,quietBoost=false,always=false){
  if((!always&&!view.portrait&&!wide&&!endlessBonuses)||!show||!focus){minimapAnchor=0;return;}
  const wideDesktop=wide&&!view.portrait;
  const w=wideDesktop?144:96,h=wideDesktop?w*worldH/worldW:64,inset=wideDesktop?14:11;
  const right=viewport.width-w-inset,left=inset,y=inset,bottom=y+h+(wide?20:0);
  if(right<left||bottom>viewport.height)return;
  const sx=viewport.width/view.width,sy=viewport.height/view.height;
  const headX=(focus.x-view.x)*sx,headY=(focus.y-view.y)*sy;
  // Include the outline, name and training legend. Return to the usual
  // corner only with extra clearance, so edge play doesn't shuffle the map.
  const padX=Math.max(15,17*sx),padY=Math.max(15,25*sy);
  const badge=focusLabel?{
    left:(focusLabel.left-view.x)*sx,right:(focusLabel.right-view.x)*sx,
    top:(focusLabel.top-view.y)*sy,bottom:(focusLabel.bottom-view.y)*sy
  }:null;
  let boostCue=null;
  if(boostHead?.boost===true&&Number.isFinite(boostHead.heading)){
    // Only the focused snake's visible cue can reserve a corner. Include
    // stroke caps for both the short marker and the ordinary curved wake.
    const dx=Math.cos(boostHead.heading),dy=Math.sin(boostHead.heading);
    const near=quietBoost?18:9,far=quietBoost?29:37,side=quietBoost?8:17;
    const ax=(boostHead.x-view.x-dx*near)*sx,bx=(boostHead.x-view.x-dx*far)*sx;
    const ay=(boostHead.y-view.y-dy*near)*sy,by=(boostHead.y-view.y-dy*far)*sy;
    const px=Math.abs(dy)*side*sx,py=Math.abs(dx)*side*sy;
    boostCue={left:Math.min(ax,bx)-px,right:Math.max(ax,bx)+px,
      top:Math.min(ay,by)-py,bottom:Math.max(ay,by)+py};
  }
  const overlays=(box,x,extra)=>box&&box.right>=x-extra&&box.left<=x+w+extra&&
     box.bottom>=y-extra&&box.top<=bottom+extra;
  const hits=(x,extra=0)=>(headX>=x-padX-extra&&headX<=x+w+padX+extra&&
    headY>=y-padY-extra&&headY<=bottom+padY+extra)||
    overlays(badge,x,extra)||overlays(boostCue,x,extra);
  const rightHits=hits(right),leftHits=hits(left);
  if(rightHits&&leftHits)return; // A very narrow board can fit neither corner safely.
  if(rightHits)minimapAnchor=1;
  else if(leftHits||!hits(right,18))minimapAnchor=0;
  const x=minimapAnchor?left:right;
  ctx.setTransform(canvas.width/viewport.width,0,0,canvas.height/viewport.height,0,0);
  ctx.fillStyle='#0e1c25ec';ctx.fillRect(x,y,w,h);
  ctx.strokeStyle='#77939e';ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,w-1,h-1);
  // Separate the camera outline from the outer rim even when the view
  // reaches a wall or fits the whole world. Retain the arena's accent.
  const cameraInset=1.5;
  const cameraLeft=Math.max(cameraInset,view.x/worldW*w);
  const cameraTop=Math.max(cameraInset,view.y/worldH*h);
  const cameraRight=Math.min(w-cameraInset,(view.x+view.width)/worldW*w);
  const cameraBottom=Math.min(h-cameraInset,(view.y+view.height)/worldH*h);
  if(cameraRight>cameraLeft&&cameraBottom>cameraTop){
    ctx.strokeStyle=arena==='ice'?'#b5e3ff':'#a1f3bb';
    ctx.strokeRect(x+cameraLeft,y+cameraTop,cameraRight-cameraLeft,cameraBottom-cameraTop);
  }
  const map=wide&&(drawTrainingMapPortals||drawTrainingMapPickups)||endlessBonuses?
    {x,y,w,h,worldW,worldH}:null;
  if(endlessBonuses?.length)drawEndlessMapPickups(ctx,map,endlessBonuses);
  if(gates&&map&&drawTrainingMapPortals)drawTrainingMapPortals(ctx,map,gates,portalArrival?.hop?.to??null);
  else if(gates)for(const gate of gates){
    const color=portalColor(gate.id);
    if(!color)continue;
    ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();
    ctx.arc(x+gate.x/worldW*w,y+gate.y/worldH*h,3.8,0,Math.PI*2);ctx.stroke();
  }
  if(wide&&online&&snapshot?.round?.phase==='active'&&drawTrainingMapPickups){
    drawTrainingMapPickups(ctx,map,magnet,shield);
    if(guideTarget&&drawTrainingTargetOutline)drawTrainingTargetOutline(ctx,map,guideTarget);
  }
  // The head mark has a stroke; pin its center far enough inside the
  // frame to keep the whole mark visible when steering along a wall.
  const pinInset=4;
  const px=x+Math.min(w-pinInset,Math.max(pinInset,focus.x/worldW*w));
  const py=y+Math.min(h-pinInset,Math.max(pinInset,focus.y/worldH*h));
  if(Number.isFinite(focus.heading)){
    // Project the active point of attention without revealing another snake.
    // Shorten the tip at a map border rather than painting over the arena.
    const dx=Math.cos(focus.heading)*w/worldW,dy=Math.sin(focus.heading)*h/worldH;
    const length=Math.hypot(dx,dy),ux=dx/length,uy=dy/length;
    const limitX=ux>0?(x+w-2-px)/ux:ux<0?(x+2-px)/ux:Infinity;
    const limitY=uy>0?(y+h-2-py)/uy:uy<0?(y+2-py)/uy:Infinity;
    const reach=Math.min(wideDesktop?10:8,limitX,limitY);
    if(reach>3){
      ctx.strokeStyle=watching?'#7dedff':'#ffcf73';ctx.lineWidth=2;ctx.beginPath();
      ctx.moveTo(px,py);ctx.lineTo(px+ux*reach,py+uy*reach);ctx.stroke();
    }
  }
  ctx.fillStyle=watching?'#a4f5ff':'#e7ffd1';ctx.beginPath();ctx.arc(px,py,2.4,0,Math.PI*2);ctx.fill();
  ctx.strokeStyle='#101b28';ctx.lineWidth=1.3;ctx.stroke();
}
function canDrawArena(){return Boolean(ctx&&viewport&&session&&!document.hidden&&!quickPageParked&&gridLayer!==null);}
function queueArenaFrame(){
 if(arenaFrame===null&&canDrawArena())arenaFrame=requestAnimationFrame(render);
}
function parkArenaFrames(){
 if(arenaFrame!==null)cancelAnimationFrame(arenaFrame);
 arenaFrame=null;frameAt=null;
}
function headNearView(x,y,view){
  // Larger than the head, shield, or the full boost wake with its caps.
  // Labels of remote snakes are only drawn when their head is inside.
  const pad=40;
  return !(x<view.x-pad||x>view.x+view.width+pad||y<view.y-pad||y>view.y+view.height+pad);
}
function drawSnakeFront(head,label,quiet){
  drawHead(ctx,head,quiet);
  if(!label)return null;
  const badge=visuals.drawFocusedSnakeLabel?.(ctx,head,label,view);
  if(badge)return badge;
  ctx.strokeStyle='#1f2c42';ctx.lineJoin='round';ctx.lineWidth=3.5;ctx.strokeText(label,head.x,head.y-19,120);
  ctx.fillStyle='#fffdf0';ctx.fillText(label,head.x,head.y-19,120);
}
// Static canvases are one pixel per world unit. Keep a sampling gutter
// beyond the visible view, so moving a fractional camera cannot reveal seams.
function arenaLayerWindow(view,width,height){
 const pad=4;
 const x=Math.max(0,Math.floor(view.x)-pad),y=Math.max(0,Math.floor(view.y)-pad);
 const right=Math.min(width,Math.ceil(view.x+view.width)+pad);
 const bottom=Math.min(height,Math.ceil(view.y+view.height)+pad);
 const w=right-x,h=bottom-y;
 return w>0&&h>0&&w*h<width*height*.9?{x,y,w,h}:null;
}
function drawArenaLayer(ctx,layer,width,height,crop){
 if(crop&&layer.width===width&&layer.height===height){
  const {x,y,w,h}=crop;
  ctx.drawImage(layer,x,y,w,h,x,y,w,h);
 }else ctx.drawImage(layer,0,0,width,height);
}
function render(now){
  arenaFrame=null;
  if(!canDrawArena()){frameAt=null;return;}
  const own=snapshot?.players.find(p=>p.id===session.id);
  // A blocked browser frame and an unprocessed feed can coincide. Record
  // the existing frame timing before the stale-feed guard parks the loop.
  const frameWasLate=frameAt!==null&&now-frameAt>500&&online&&!deviceControlsUnavailable();
  if(frameWasLate)paintFrameTiming(now,own);
  if(arenaMotionPhase(snapshot))waitForPlayableFrame(now,visibleFeedSilenceMs,true);
  const connected=online&&!deviceControlsUnavailable();
  const animated=arenaMotionPhase(snapshot,connected);
  const dt=frameAt===null?0:Math.max(0,Math.min(50,now-frameAt));
  if(animated){
    frameAt=now;
    queueArenaFrame();
    updateFps(now);
    if(!frameWasLate)paintFrameTiming(now,own);
  }else if(frameAt!==null){
    frameAt=null;resetFps();
  }
  const ownDraw=drawOwn(own,now,dt,connected);
  const wide=wideTraining(session);
  const pair=animated?interpolationPair(frames,peerTimeline.sample(now)):null;
  let cameraTarget=ownDraw,watchedId=null;
  if(own&&!own.alive&&spectateView?.seat===session&&snapshot.round?.phase==='active'&&
     spectateView.round===snapshot.round.number&&spectateView.id){
    const target=snapshot.players.find(p=>p.id===spectateView.id&&p.alive);
    if(target){
      const next=pair?.after.players.get(target.id);
      cameraTarget=next?.alive?interpolatePlayer(pair.before.players.get(target.id),next,pair.mix):target;
      watchedId=target.id;
    }
  }
  view=cameraView({width:worldW,height:worldH},{width:viewport.width,height:viewport.height,portrait:portrait.matches,wide},cameraTarget,animated?view:null,dt,
    snapshot?.rules==='v2'?motion.gameplayZoom?.((watchedId?snapshot.players.find(p=>p.id===watchedId):own)?.body?.length??12):null);
  const sx=canvas.width/view.width,sy=canvas.height/view.height;
  ctx.setTransform(sx,0,0,sy,-view.x*sx,-view.y*sy);
  const crop=arenaLayerWindow(view,worldW,worldH);
  if(gridLayer)drawArenaLayer(ctx,gridLayer,worldW,worldH,crop);
  else{
    // Main canvas is still playable: use a plain floor and clear wall cue.
    const ice=(snapshot?.arena??session.arena)==='ice';
    ctx.fillStyle=ice?'#334c75':'#234f4c';
    ctx.fillRect(0,0,worldW,worldH);
    ctx.strokeStyle=ice?'#a9eaff':'#75eac8';ctx.lineWidth=4;
    ctx.strokeRect(4,4,worldW-8,worldH-8);
  }
  if(snapshot){
    if(foodLayer){
      if(foodDeferred)syncFoodLayer(snapshot);
      if(foodAt!==null)drawArenaLayer(ctx,foodLayer.c,worldW,worldH,crop);
    }else{
      const foodTints=snapshotFoodTints(snapshot);
      drawFood(ctx,snapshot.food,worldW,worldH,foodTints,false);
      foodAt={food:snapshot.food,tints:foodTints};
    }
    const quiet=quietEffects;
    const showBoost=connected&&(!snapshot.round||snapshot.round.phase==='active');
    const arena=snapshot.arena??session.arena;
    const ownPair=animated?interpolationPair(frames,now-32):null;
    let gates=null,magnet=null,shield=null;
    if(wide&&connected&&snapshot.round?.phase==='active'&&own?.alive===true){
      const gateA=trainingPortal(snapshot,'a'),gateB=trainingPortal(snapshot,'b');
      if(gateA&&gateB){
        gates=[gateA,gateB];
        for(const gate of gates)drawPortalGate(ctx,gate,now,quiet,view);
      }
      paintPortalJump(now);
      if(portalArrival)drawPortalArrival(ctx,portalArrival,now-portalArrival.at,quiet,view);
      magnet=trainingPickup(snapshot,'magnet');shield=trainingPickup(snapshot,'shield');
      if(magnet)drawMagnetPickup(ctx,magnet,now,quiet,view);
      if(shield)drawBodyShieldPickup(ctx,shield,now,quiet,view);
      if(ownDraw){
        if(magnetLeft(own))drawMagnetAura(ctx,ownDraw,now,quiet);
        if(own.bodyShield===true)drawBodyShieldAura(ctx,ownDraw,quiet);
        else{
          const broken=bodyShieldBreakLeft(own);
          if(broken)drawBodyShieldBreak(ctx,ownDraw,broken,quiet);
        }
      }
    }
    if(snapshot.rules==='v2'){
      for(const pickup of Array.isArray(snapshot.bonuses)?snapshot.bonuses:[]){
        if(!pickup||!Number.isFinite(pickup.x)||!Number.isFinite(pickup.y)||
           pickup.x<0||pickup.x>worldW||pickup.y<0||pickup.y>worldH)continue;
        if(pickup.kind==='magnet')drawMagnetPickup(ctx,pickup,now,quiet,view);
        else drawGameplayPickup(ctx,pickup,view);
      }
      if(connected&&own?.alive===true&&ownDraw&&(!snapshot.round||snapshot.round.phase==='active')){
        if(magnetLeft(own))drawMagnetAura(ctx,ownDraw,now,quiet);
        if(Number.isSafeInteger(own.speedMs)&&own.speedMs>0||Number.isSafeInteger(own.doubleMs)&&own.doubleMs>0)
          visuals.drawGameplayPowerAura?.(ctx,ownDraw,own,now,quiet);
      }
    }
    const effectView=view.portrait||wide||view.adaptive?view:null;
    drawImpacts(ctx,impacts,now,quiet||!connected,effectView);
    drawFoodBursts(ctx,foodBursts,now,quiet||!connected,effectView);
    ctx.font='bold 15px system-ui';ctx.textAlign='center';
    let front=null,frontLabel='';
    for(const p of snapshot.players){
      const own=p.id===session.id;
      if(!p.alive){if(own)pose=null;continue;}
      let x=p.x,y=p.y,heading=p.heading,trail=p.body,oldTrail=null,newTrail=null,blend=1;
      const trailPair=own?ownPair:pair;
      if(trailPair){
        const prev=trailPair.before.players.get(p.id),next=trailPair.after.players.get(p.id);
        if(next?.alive){const point=interpolatePlayer(prev,next,trailPair.mix);x=point.x;y=point.y;heading=point.heading??heading;trail=next.body;if(point!==next){oldTrail=prev;newTrail=next;blend=trailPair.mix;}}
      }
      if(own&&ownDraw){x=ownDraw.x;y=ownDraw.y;heading=ownDraw.heading??heading;}
      // Desktop V2 also crops the camera. Skip only whole trails beyond
      // that view; an off-screen head can still have visible body segments.
      if(!effectView||trailVisible(x,y,trail,oldTrail,effectView)){
       ctx.lineCap='round';ctx.lineJoin='round';
       ctx.beginPath();ctx.moveTo(x,y);
       if(oldTrail){
         const shift=Math.max(0,newTrail.bodySerial-oldTrail.bodySerial),body=oldTrail.body;
         for(let i=0;i<trail.length;i++){
           const to=trail[i],from=body[i-shift],ax=from?from[0]:oldTrail.x,ay=from?from[1]:oldTrail.y;
           ctx.lineTo(ax+(to[0]-ax)*blend,ay+(to[1]-ay)*blend);
         }
       }else for(let i=0;i<trail.length;i++)ctx.lineTo(trail[i][0],trail[i][1]);
       // Keep the silhouette visible behind light skins on Ice and on
       // small screens, even while the shield softens the skin fill.
       ctx.strokeStyle='#11182a';ctx.lineWidth=20;ctx.stroke();
       ctx.globalAlpha=p.shield?0.65:1;
       ctx.strokeStyle=p.color;ctx.lineWidth=14;ctx.stroke();
       ctx.globalAlpha=1;
      }
      const watched=watchedId===p.id&&connected;
      const near=headNearView(x,y,view);
      // A distant head doesn't imply a distant tail; body visibility was
      // resolved independently above, including the interpolated old trail.
      if(!own&&!watched&&!near)continue;
      const wake=showBoost&&(own?gameplayBoost(snapshot,p,boosting):p.boost)&&near;
      const spawnShield=own&&connected&&p.shield===true&&(!snapshot.round||snapshot.round.phase==='active');
      const head={x,y,heading,color:p.color,own,shield:p.shield,boost:wake,arena,watched,spawnShield};
      const visible=own||watched||x>=view.x&&x<=view.x+view.width&&y>=view.y&&y<=view.y+view.height;
      const label=visible?(p.bot?p.nick+' [бот]':p.nick):'';
      // Keep just the active point of attention over later trails and labels.
      // No new paint work per snake, sorting, or change to collision geometry.
      if(own||watched){front=head;frontLabel=label;}
      else drawSnakeFront(head,label,quiet);
    }
    const focusLabel=front?drawSnakeFront(front,frontLabel,quiet):null;
    const watching=front?.watched===true;
    const endlessBonuses=canShowEndlessMap(snapshot,own,connected)?
      (Array.isArray(snapshot.bonuses)?snapshot.bonuses:[]):null;
    const showBonusCompass=preferences.minimap!=='off'&&endlessBonuses?.length&&front?.own;
    paintBonusCompass(showBonusCompass?motion.offscreenBonusHint?.(endlessBonuses,view,{width:worldW,height:worldH},front):null);
    if(preferences.minimap!=='off')
      minimap(view,watching?front:ownDraw,wide,watching||own?.alive===true,gates,magnet,shield,wideChallengeTarget,
        watching,endlessBonuses,focusLabel,arena,front,quiet,preferences.minimap==='always');
    else minimapAnchor=0;
  }
}
// Keep keyboard scrolling inside a clipped score list, not the page.
function scrollScoreList(e){
 const list=e.currentTarget,limit=list.scrollHeight-list.clientHeight;
 if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||limit<=0)return;
 const page=Math.max(24,list.clientHeight-12);
 const next={Home:()=>0,End:()=>limit,ArrowUp:()=>list.scrollTop-24,ArrowDown:()=>list.scrollTop+24,
  PageUp:()=>list.scrollTop-page,PageDown:()=>list.scrollTop+page};
 if(!Object.prototype.hasOwnProperty.call(next,e.key))return;
 e.preventDefault();list.scrollTop=Math.max(0,Math.min(limit,next[e.key]()));
}
$('result-own-row')?.addEventListener('click',()=>{
 const button=$('result-own-row'),list=$('round-results'),shown=shownFinal,r=snapshot?.round;
 if(document.hidden||button.hidden||list.hidden||$('overlay').hidden||
    !session||shown?.seat!==session||r?.phase!=='finished'||r.number!==shown.number)return;
 const row=list.querySelector('.result-own');
 if(!row)return;
 // Scroll the result list only; do not jump the whole arena on phones.
 const outer=list.getBoundingClientRect(),inner=row.getBoundingClientRect();
 const top=outer.top+list.clientTop,bottom=top+list.clientHeight;
 if(inner.top<top)list.scrollTop+=inner.top-top;
 else if(inner.bottom>bottom)list.scrollTop+=inner.bottom-bottom;
 row.focus({preventScroll:true});
});
for(const id of ['scores','round-results'])$(id)?.addEventListener?.('keydown',scrollScoreList);
const directions={ArrowLeft:1,ArrowRight:2,ArrowUp:4,ArrowDown:8,KeyA:1,KeyD:2,KeyW:4,KeyS:8};
function keyAim(){
 // Arrows and WASD are aliases for one cardinal input, not two votes.
 let mask=0;for(const k of keys)mask|=directions[k];
 const x=Number(Boolean(mask&2))-Number(Boolean(mask&1));
 const y=Number(Boolean(mask&8))-Number(Boolean(mask&4));
 if(x||y)setAngle(Math.atan2(y,x));
}
const gameKeyTarget=target=>target===canvas||target===document.body||target===boostControl;
function spectatorArrow(e){
 if(e.target!==e.currentTarget||e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||
    !['ArrowLeft','ArrowRight'].includes(e.code))return;
 if(!e.repeat&&cycleSpectatorView(e.code==='ArrowLeft'))e.preventDefault();
}
for(const element of [canvas,$('spectator-prev'),$('spectator-next')])element?.addEventListener?.('keydown',spectatorArrow);

addEventListener('keydown',e=>{
 if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||!online||!session||!roundPlaying()||
  !gameInputPageActive()||!gameKeyTarget(e.target)||snapshot?.players.find(p=>p.id===session.id)?.alive!==true)return;
 const wantsBoost=e.code==='Space'||(e.code==='Enter'&&e.target===boostControl);
 if(wantsBoost){
  if(boostControl.disabled){
   // During live steering Space belongs to the board even when the
   // snake lacks mass. Do not scroll, queue a hold, or send a boost.
   if(e.code==='Space')e.preventDefault();
   return;
  }
  e.preventDefault();
  // Space and the focused button's Enter are independent holds, like
  // a keyboard hold plus a touch. Releasing one must not drop the other.
  if(!e.repeat&&!boostKeys.has(e.code)){boostKeys.add(e.code);syncBoostInput(e.isTrusted===true);}
 }else if(Object.prototype.hasOwnProperty.call(directions,e.code)){
  e.preventDefault();
  if(!e.repeat){keys.add(e.code);steeringSource='keyboard';hideTouchAim();keyAim();}
 }
});
addEventListener('keyup',e=>{
 if(boostKeys.delete(e.code))syncBoostInput(e.isTrusted===true);
 if(keys.delete(e.code)&&steeringSource==='keyboard')keyAim();
});
document.addEventListener('focusin',e=>{if(session&&!gameKeyTarget(e.target))clearGameInput();});
addEventListener('blur',clearGameInput);
function hideTouchAim(){
 if(touchAimMarker&&!touchAimMarker.hidden)touchAimMarker.hidden=true;
}
function paintTouchAim(e,rect){
 if(!touchAimMarker||!preferences.touchAim||!online||!session||!roundPlaying()||
  e.pointerType!=='touch'||e.pointerId!==trackedPointer||!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY)){
  hideTouchAim();return;
 }
 const safe=(point,start,span)=>{
  const inset=Math.min(19,span/2);
  return Math.round(Math.max(inset,Math.min(span-inset,point-start)));
 };
 const x=safe(e.clientX,rect.left,rect.width),y=safe(e.clientY,rect.top,rect.height);
 touchAimMarker.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%)';
 if(touchAimMarker.hidden)touchAimMarker.hidden=false;
}
function aim(e){
 if(!online||!roundPlaying()||!gameInputPageActive()){hideTouchAim();return;}
 const own=snapshot?.players.find(p=>p.id===session?.id);if(!own?.alive||!view){hideTouchAim();return;}
 // The HUD can move the canvas without resizing it. Translate pointer
 // coordinates using its current position; keep the render cache unchanged.
 const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height){hideTouchAim();return;}
 paintTouchAim(e,rect);
 const head=pose||own,point=cameraPoint(view,rect,e.clientX,e.clientY);
 const dx=point.x-head.x,dy=point.y-head.y;
 if(Math.hypot(dx,dy)>9){steeringSource=e.pointerType||'pointer';setAngle(Math.atan2(dy,dx));}
}
// Keep independent touch contacts for steering and boost, but do not
// capture right/middle mouse clicks or a pen's barrel button as gameplay.
const gameplayPress=e=>e.pointerType==='touch'||e.button===0;
const canCaptureArena=()=>online&&gameInputPageActive()&&roundPlaying()&&
 snapshot?.players.find(p=>p.id===session?.id)?.alive===true;
// With another mouse button still down, the browser reports releasing
// the primary button as pointermove, and delays pointerup until all release.
const primaryReleased=e=>e.pointerType!=='touch'&&Number.isInteger(e.buttons)&&(e.buttons&1)===0;
function captureGamePointer(element,id){
 if(typeof element.setPointerCapture!=='function')return false;
 try{element.setPointerCapture(id);return true;}
 catch{return false;} // A contact can already have been cancelled.
}
function releaseGameCapture(element,id){
 try{if(element.hasPointerCapture?.(id))element.releasePointerCapture(id);}catch{/* Already cancelled. */}
}
canvas.addEventListener('pointermove',e=>{
 if(e.pointerId===trackedPointer&&primaryReleased(e)){
  trackedPointer=null;hideTouchAim();releaseGameCapture(canvas,e.pointerId);
 }
 // Mouse hover still steers on desktop, but a second pointing device
 // must not take over while a touch or pen is steering the arena.
 if(e.pointerId===trackedPointer||(trackedPointer===null&&e.pointerType==='mouse'))aim(e);
});
canvas.addEventListener('pointerdown',e=>{
 if(!canCaptureArena()||spectateView?.seat===session||!gameplayPress(e)||
    (trackedPointer!==null&&trackedPointer!==e.pointerId)||!captureGamePointer(canvas,e.pointerId))return;
 trackedPointer=e.pointerId;trackedPointerType=e.pointerType;aim(e);
});
for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>{if(e.pointerId===trackedPointer){trackedPointer=null;hideTouchAim();}});
boostControl.addEventListener('pointerdown',e=>{
 if(!gameInputPageActive()||!gameplayPress(e)||boostControl.disabled||boostPointer!==null||
    !captureGamePointer(boostControl,e.pointerId))return;
 e.preventDefault();boostPointer=e.pointerId;boostPointerType=e.pointerType;syncBoostInput(e.isTrusted===true);
});
function releaseBoostPointer(e,explicit=false){
 if(e.pointerId!==boostPointer)return;
 boostPointer=null;
 if(explicit)releaseGameCapture(boostControl,e.pointerId);
 const authored=e.isTrusted===true&&(explicit||e.type==='pointerup');
 if(!authored)lesson?.interrupt();
 syncBoostInput(authored);
}
function retireRotationAim(){
 rotationEpoch++;
 if(!positionalControl(steeringSource))return;
 angle=queue?.lastAim()??authoritativeAim(snapshot?.players.find(p=>p.id===session?.id),0);
 steeringSource=null;
}
function cancelRotationTouches(){
 // Retire screen-space intent even if the browser delivered pointercancel
 // before the orientation event. Keyboard and mouse holds stay independent.
 retireRotationAim();
 if(trackedPointer!==null&&positionalControl(trackedPointerType)){
  const id=trackedPointer;trackedPointer=null;hideTouchAim();releaseGameCapture(canvas,id);
 }
 if(boostPointer!==null&&positionalControl(boostPointerType))releaseBoostPointer({pointerId:boostPointer},true);
}
boostControl.addEventListener('pointermove',e=>{if(primaryReleased(e))releaseBoostPointer(e,true);});
for(const type of ['pointerup','pointercancel','lostpointercapture'])boostControl.addEventListener(type,e=>releaseBoostPointer(e));
// A foreground event is not evidence that the game feed kept advancing.
const foregroundFreshnessMs=300,visibleFeedSilenceMs=600;
function waitForPlayableFrame(now,threshold,recordLiveGap=false){
 const round=snapshot?.round;
 const playing=round?.phase==='active'||round?.phase==='countdown'||Boolean(snapshot&&round==null&&session?.mode==='sandbox');
 if(session&&online&&playing&&gameInputPageActive()&&now-latestAt>=threshold){
  if(recordLiveGap)recordTrainingFeedGap();
  pendingFeedBaseline=playableFeedBaseline(snapshot);awaitingNetworkSnapshot=true;
  resetLinkQuality();resetGameResponse();parkSnapshotMusic();
  closeLeaveConfirmation();
  pose=null;clearGameInput();hideLiveGameCues();paintNetworkStatus();paintLinkInterruption(round);
  if(round?.phase==='countdown')overlay(roundRu.countdownOffline);
  else retainSpectatorView();
  paintTrainingPowers();if(snapshot?.rules==='v2')paintGameplayPowers();parkTrainingLesson(true);paintWideChallenge(null);
  syncRoomActionButtons();boostControl.disabled=true;
 }
}
function resumeArenaView(){
 waitForPlayableFrame(performance.now(),foregroundFreshnessMs);
 queueArenaFrame();
}
document.addEventListener('visibilitychange',()=>{resetLinkQuality();resetFps();if(document.hidden){cancelQuickContinuation();closeLeaveConfirmation();resetGameResponse();parkArenaFrames();hideLiveGameCues();paintTrainingPowers();if(snapshot?.rules==='v2')paintGameplayPowers();clearPortalVisual();parkTrainingLesson();paintWideChallenge(null);pauseQuickWait();clearGameInput();}else resumeArenaView();});
addEventListener('offline',()=>{
 cancelQuickContinuation();closeLeaveConfirmation();
 noteBrowserOffline();hideLiveGameCues();parkSnapshotMusic();resetFrameTiming();paintTrainingPowers();parkTrainingLesson(true);if(snapshot?.rules==='v2')paintGameplayPowers();paintWideChallenge(null);resetRoomReadiness();paintStartRosterNote(null);
 if(session)syncRoomActionButtons();
 if(session&&snapshot?.round){
  paintWaitingRoster(snapshot.round);
  const missing=paintRoundClock(snapshot.round);
  if(paintQueuedRoundNotice(snapshot.round))overlay('Очередь пока не подтверждена');
  else if(missing&&online&&snapshot.round.phase==='countdown')overlay(roundRu.countdownOffline);
  else if(online&&spectateView?.seat===session&&spectateView.round===snapshot.round.number&&snapshot.round.phase==='active'){
   const watched=snapshot.players.find(p=>p.id===spectateView.id);
   paintSpectator(watched);
  }
 }
 clearRoomRefreshOffer();pauseQuickWait();clearGameInput();
 if(session){boostControl.disabled=true;queueArenaFrame();}
});
addEventListener('online',paintNetworkStatus);
addEventListener('pagehide',()=>{quickPageParked=true;cancelQuickContinuation();closeLeaveConfirmation();resetGameResponse();resetFrameTiming();parkArenaFrames();hideLiveGameCues();clearGameInput();resetInviteFallback();paintTrainingPowers();if(snapshot?.rules==='v2')paintGameplayPowers();clearPortalVisual();parkTrainingLesson();paintWideChallenge(null);pauseQuickWait();});
addEventListener('pageshow',()=>{quickPageParked=false;resumeArenaView();});
async function openTrainingFromQuick(){return exitSoloQuickFor('training');}
function paintQuickExitStatus(message){
 if(quickExitStatus)quickExitStatus.textContent=message;
}
async function exitSoloQuickFor(destination){
 const training=destination==='training',button=training?quickTraining:quickRooms;
 const seat=session,leave=$('leave');
 if(!button||button.hidden||!quickWait||quickWait.seat!==seat||
    !quickWaitingAlone()||quickTrainingFlight||leave.disabled||
    (training&&elapsedQuickWait(quickWait,latestAt)<quickWaitOfferMs))return;
 let release,openDestination=false;
 const flight={seat,followUp:true,settled:new Promise(resolve=>{release=resolve;})};
 quickTrainingFlight=flight;leave.disabled=true;
 for(const option of [quickTraining,quickRooms])option?.setAttribute?.('aria-disabled','true');
 paintQuickExitStatus('Жду подтверждения отмены поиска…');
 const unconfirmed=training?'Переход не подтверждён. Тренировка не запущена.':
  'Выход из поиска не подтверждён. Список комнат не открыт.';
 try{
  // Do not fall back to general /leave or replay an ambiguous cancellation.
  const response=await fetch(endpoint(seat,'leave-waiting'),{method:'POST',headers:auth(seat),
   signal:requestTimeoutSignal(2500),redirect:'error'});
  const data=await response.json().catch(()=>null);
  if(quickTrainingFlight!==flight||session!==seat)return;
  if(!response.ok||response.status!==200||data?.ok!==true||data?.trainingReady!==true){
   const message=response.status===409&&data?.error==='quick_already_matched'?
    'Соперник уже найден. Быстрый матч продолжается.':unconfirmed;
   state(message);paintQuickExitStatus(message);return;
  }
  if(!canFollowQuickExit(flight)){
   returnToLobby(training?'Поиск отменён. Тренировку можно открыть из меню.':'Поиск отменён. Комнаты можно открыть из меню.');
   return;
  }
  returnToLobby();
  openDestination=true;
 }catch{
  if(session===seat){state(unconfirmed);paintQuickExitStatus(unconfirmed);}
 }finally{
  if(quickTrainingFlight===flight){
   quickTrainingFlight=null;leave.disabled=false;
   for(const option of [quickTraining,quickRooms])option?.removeAttribute?.('aria-disabled');
  }
  release();
 }
 if(!openDestination)return;
 if(training)await joinRoom('training',false,false,null,seat.arena);
 else if(!session&&!document.hidden&&!quickPageParked){
  const directory=$('room-directory');
  if(directory){directory.open=true;directory.querySelector('summary')?.focus();}
 }
}
quickTraining?.addEventListener('click',()=>{void openTrainingFromQuick();});
quickRooms?.addEventListener('click',()=>{void exitSoloQuickFor('rooms');});
async function requeueFinishedQuick(seat){
 const leave=$('leave');
 if(!seat?.quick||session!==seat||!online||snapshot?.round?.phase!=='finished'||
    quickTrainingFlight||quickRematchFlight||leave.disabled||!gameInputPageActive())return;
 const note='Выход из прошлого матча не подтверждён. Новый поиск не начат.';
 let release,start=false;
 const flight={seat,followUp:true,settled:new Promise(resolve=>{release=resolve;})};
 quickRematchFlight=flight;leave.disabled=true;
 try{
  const response=await fetch(endpoint(seat,'leave'),{method:'POST',headers:auth(seat),
    signal:requestTimeoutSignal(2500),redirect:'error'});
  const data=response.headers.get('content-type')?.includes('application/json')
    ?await response.json().catch(()=>null):null;
  if(quickRematchFlight!==flight||session!==seat)return;
  // A 401 can be a rotated controller. Even a room-specific 404 could
  // come from the wrong instance after routing changes. Only the server's
  // exact leave acknowledgement authorizes automatic search from results.
  if(response.status!==200||data?.ok!==true){
    state(note);return;
  }
  start=canFollowQuickExit(flight);
  returnToLobby(start?'':'Предыдущий матч закрыт. Новый поиск можно начать из меню.');
 }catch{
  if(session===seat)state(note);
 }finally{
  if(quickRematchFlight===flight){quickRematchFlight=null;leave.disabled=false;}
  release();
 }
 if(start&&!session&&!document.hidden&&!quickPageParked)await joinRoom('quick',false,false,null,seat.arena);
}
let roomRefreshOffer=null;
function roomRefreshMatches(offer,r){
 return Boolean(offer&&(r?.phase==='waiting'||r?.phase==='finished')&&isSameStartState(offer,r));
}
function clearRoomRefreshOffer(){
 roomRefreshOffer=null;
 const button=$('room-refresh-client');
 if(button){
  const wasFocused=!button.hidden&&document.activeElement===button;
  button.hidden=true;button.disabled=false;
  if(wasFocused)focusArena();
 }
}
function syncRoomRefreshOffer(r){
 if(roomRefreshOffer&&!roomRefreshMatches(roomRefreshOffer,r))clearRoomRefreshOffer();
}
$('room-refresh-client')?.addEventListener('click',e=>{
 const button=e.currentTarget;
 if(button.hidden||button.disabled||!online||!gameInputPageActive()||
    !roomRefreshMatches(roomRefreshOffer,snapshot?.round))return;
 button.disabled=true;
 location.reload();
});
function setRoomActionCue(id,text=''){
 const note=$(id+'-cue');if(!note)return;
 if($(id).hidden)text='';
 if(note.textContent!==text)note.textContent=text;
 note.hidden=!text;
}
function resetRoomActions(){
 clearRoomRefreshOffer();
 startProblem=null;roomActionFlights.clear();
 for(const id of ['round-start','respawn']){const button=$(id);button.disabled=false;button.removeAttribute('aria-disabled');setRoomActionCue(id);}
}
const roomActionsConnected=()=>online&&!deviceControlsUnavailable();
const roomActionTimeoutMs=6000;
const startReplyUnknown='Нет ответа на запуск. Проверь состояние раунда перед повтором.';
const respawnReplyUnknown='Нет ответа на возрождение. Проверь состояние змейки перед повтором.';
const respawnRefused='Не удалось возродиться. Попробуй ещё раз.';
const respawnNoSpace='Пока нет безопасного места. Подожди немного и попробуй снова.';
const respawnTooSoon='Слишком быстро. Подожди секунду перед повтором.';
const respawnAlreadyAlive='Змейка уже вернулась. Жду обновления арены.';
const respawnNotices=new Set([respawnReplyUnknown,respawnRefused,respawnNoSpace,respawnTooSoon,respawnAlreadyAlive]);
function respawnRefusal(status,error){
 if(status===409&&error==='no_spawn')return respawnNoSpace;
 if(status===429&&error==='respawn_rate')return respawnTooSoon;
 if(status===409&&error==='already_alive')return respawnAlreadyAlive;
 return respawnRefused;
}
function syncRoomActionButtons(){
 const connected=roomActionsConnected();
 for(const id of ['round-start','respawn']){
  const button=$(id),pending=roomActionFlights.has(id),disabled=!connected;
  if(button.disabled!==disabled)button.disabled=disabled;
  if(pending&&!disabled)button.setAttribute('aria-disabled','true');
  else button.removeAttribute('aria-disabled');
  if(disabled)setRoomActionCue(id);
 }
}
function beginRoomAction(id){
 const seat=session,button=$(id);
 if(!seat||!roomActionsConnected()||button.disabled||roomActionFlights.has(id))return null;
 const flight={id,seat,button};
 roomActionFlights.set(id,flight);
 setRoomActionCue(id,id==='respawn'?'Запрашиваю возрождение…':seat.quick?'Открываю новый поиск…':'Запрашиваю запуск…');
 // Keep focus on the same action until a live frame actually hides it.
 syncRoomActionButtons();
 return flight;
}
function ownsRoomAction(flight){return session===flight.seat&&roomActionFlights.get(flight.id)===flight;}
function noteRespawnSnapshot(own){
 const flight=roomActionFlights.get('respawn');
 // Once confirmed by a live snapshot, another collision is a separate event.
 if(own.alive&&flight&&flight.seat===session)flight.confirmed=true;
 if(own.alive&&online&&respawnNotices.has($('status').textContent))state('В сети');
}
function reportRoomAction(flight,message){
 flight.cue=message;state(message);
}
// The action response and authoritative game stream can arrive in either order.
function isSameStartState(attempt,round){
 return session===attempt.seat&&round?.number===attempt.number&&round?.phase===attempt.phase&&round?.host===attempt.host;
}
function clearStartProblem(){
 const prior=startProblem;startProblem=null;
 if(prior&&gameStatusText===prior.message&&roomActionsConnected())state('В сети');
}
function syncStartProblem(round){
 if(startProblem&&!isSameStartState(startProblem,round))clearStartProblem();
}
function reportStartProblem(flight,attempt,message){
 startProblem={...attempt,message};
 reportRoomAction(flight,message);
}
function endRoomAction(flight){
 if(!ownsRoomAction(flight))return;
 roomActionFlights.delete(flight.id);setRoomActionCue(flight.id,flight.cue);syncRoomActionButtons();
}
$('round-start').onclick=async()=>{
 if($('leave').disabled)return;
 const flight=beginRoomAction('round-start');if(!flight)return;
 const current=flight.seat,roundBefore=snapshot?.round;
 const attempt={seat:current,number:roundBefore?.number,phase:roundBefore?.phase,host:roundBefore?.host};
 const relevant=()=>ownsRoomAction(flight)&&roomActionsConnected()&&isSameStartState(attempt,snapshot?.round);
 clearRoomRefreshOffer();
 try{
  if(current.quick){await requeueFinishedQuick(current);return;}
  const ordinary=current.mode==='timed'&&!current.training;
  const roster=roundBefore?.lobby?.startRoster;
  const guarded=ordinary&&(roundBefore?.phase==='waiting'||roundBefore?.phase==='finished')&&
    typeof roster==='string'&&/^[a-f0-9]{24}$/.test(roster);
  const headers={...auth(current),...(ordinary?admissionProtocol:{}),...(guarded?{'X-Snake-Start-Roster':roster}:{})};
  const r=await fetch(endpoint(current,'start-round'),{method:'POST',headers,signal:requestTimeoutSignal(roomActionTimeoutMs),redirect:'error'});
  const data=await r.json();
  if(!relevant())return;
  if(r.status===409&&data?.error==='client_upgrade_required'){
   reportStartProblem(flight,attempt,refreshHint);
   const button=$('room-refresh-client');
   const offer=attempt;
   if(button&&roomRefreshMatches(offer,snapshot?.round)&&online&&gameInputPageActive()){
    roomRefreshOffer=offer;button.hidden=false;
   }
   return;
  }
  if(!r.ok)reportStartProblem(flight,attempt,errors[data?.error]||'Не удалось начать раунд.');
  else if(data?.ok!==true)throw Error('unconfirmed_round_start');
  else clearStartProblem();
 }catch{
  // A lost HTTP reply does not mean the server rejected the start.
  if(relevant())reportStartProblem(flight,attempt,startReplyUnknown);
 }finally{endRoomAction(flight);}
};
$('respawn').onclick=async()=>{
 const flight=beginRoomAction('respawn');if(!flight)return;
 try{
  const r=await fetch(endpoint(flight.seat,'respawn'),{method:'POST',headers:auth(flight.seat),
    signal:requestTimeoutSignal(roomActionTimeoutMs),redirect:'error'});
  if(!ownsRoomAction(flight))return;
  const data=r.ok?await r.json():r.headers.get('content-type')?.includes('application/json')
   ?await r.json().catch(()=>null):null;
  if(!ownsRoomAction(flight))return;
  if(!r.ok){
   if(!flight.confirmed&&roomActionsConnected())reportRoomAction(flight,respawnRefusal(r.status,data?.error));
  }else{
   if(data?.ok!==true)throw Error('unconfirmed_respawn');
   if(roomActionsConnected()&&respawnNotices.has($('status').textContent))state('В сети');
   if(!flight.confirmed){pose=null;clearGameInput();angle=0;sendControl();}
  }
 }catch{
  if(ownsRoomAction(flight)&&roomActionsConnected()&&!flight.confirmed){
   reportRoomAction(flight,respawnReplyUnknown);
   }
 }finally{endRoomAction(flight);}
};
function exitRoom(){
 const exiting=session;
 if(!exiting)return;
 if(!exiting.quick&&exiting.mode!=='timed'&&exiting.listedRoom!==true){returnToLobby();return;}
 // Explicit exit is independent of the receipt. The two Quick shortcuts
 // and rematch still wait for the receipt before starting another action.
 const cancelSearch=exiting.quick&&snapshot?.round?.phase==='waiting';
 if(navigator.onLine===false){
  returnToLobby(cancelSearch?'Ты вернулся в меню. Нет связи: запрос на отмену поиска не отправлен.':
   'Ты вернулся в меню. Нет связи: запрос на выход не отправлен.');
  return;
 }
 const release=fetch(endpoint(exiting,'leave'),{method:'POST',headers:auth(exiting),
  signal:requestTimeoutSignal(2500),redirect:'error'});
 returnToLobby();
 const revision=lobbyMessageRevision;
 void (async()=>{
  try{
   const reply=await release;
   if(!reply.ok||(await reply.json())?.ok!==true)throw Error('leave_unconfirmed');
  }catch{
   // Don't report an old room's acknowledgement in a new visit or
   // repeat a write that might already have reached the server.
   if(!session&&!joiningRoom&&lobbyMessageRevision===revision&&!$('lobby').hidden)
    lobbyMessage(cancelSearch?'Сервер не подтвердил отмену поиска. Ты вернулся в меню.':
     'Сервер не подтвердил выход из комнаты. Ты вернулся в меню.');
  }
 })();
}
const leaveConfirmation=$('leave-confirm'),leaveButton=$('leave');
let leavePrompt=null;
const roundLocksExit=r=>r?.phase==='countdown'||r?.phase==='active';
function leavePromptMatches(r){
 return Boolean(leavePrompt&&!document.hidden&&!quickPageParked&&leavePrompt.seat===session&&
  leavePrompt.offline===(navigator.onLine===false)&&leavePrompt.awaiting===awaitingNetworkSnapshot&&
  roundLocksExit(r)&&r.number===leavePrompt.number);
}
function syncLeaveConfirmation(r){
 if(leavePrompt&&!leavePromptMatches(r))closeLeaveConfirmation();
}
function closeLeaveConfirmation(){
 leavePrompt=null;
 if(leaveConfirmation?.open)leaveConfirmation.close();
}
async function requestRoomExit(){
 if(leaveButton.disabled||quickTrainingFlight)return;
 leaveButton.disabled=true;
 try{await exitRoom();}finally{leaveButton.disabled=false;}
}
leaveButton.onclick=()=>{
 if(!session||document.hidden||quickPageParked||leaveButton.disabled||quickTrainingFlight||leaveConfirmation?.open)return;
 // A live Quick round is still a match; the waiting queue can be
 // canceled immediately and training keeps its one-step exit.
 const needsChoice=session.mode==='timed'&&!session.training&&
  roundLocksExit(snapshot?.round)&&snapshot.players.some(p=>p.id===session.id&&p.alive===true);
 if(needsChoice){
  leavePrompt={seat:session,number:snapshot.round.number,offline:navigator.onLine===false,awaiting:awaitingNetworkSnapshot};
  if(typeof leaveConfirmation?.showModal==='function'){
   try{leaveConfirmation.showModal();return;}catch{if(leaveConfirmation.open)return;}
  }
  // Old browsers or embedded pages may not support modal dialogs.
  // Never turn a failed confirmation UI into an immediate departure.
  let accepted=false;
  try{accepted=globalThis.confirm?.('Выйти из раунда? Матч продолжится без тебя.')===true;}catch{/* Stay in the match. */}
  const same=leavePromptMatches(snapshot?.round);
  closeLeaveConfirmation();
  if(!same)return;
  if(!accepted){focusArena();return;}
 }
 return requestRoomExit();
};
function cancelLeaveConfirmation(){
 const canReturn=leaveConfirmation?.open&&leavePromptMatches(snapshot?.round);
 closeLeaveConfirmation();
 // “Stay” should put the keyboard back in the arena, not on the
 // same Exit button. Closing because a round ended does not do this.
 if(canReturn&&!document.hidden)canvas.focus({preventScroll:true});
}
$('leave-cancel')?.addEventListener('click',cancelLeaveConfirmation);
leaveConfirmation?.addEventListener('cancel',e=>{e.preventDefault();cancelLeaveConfirmation();});
$('leave-accept')?.addEventListener('click',()=>{
 if(!leaveConfirmation?.open||!leavePrompt)return;
 if(!leavePromptMatches(snapshot?.round)){closeLeaveConfirmation();return;}
 closeLeaveConfirmation();
 void requestRoomExit();
});

const shareButton=$('share'),inviteFallback=$('invite-fallback'),inviteLink=$('invite-link'),dismissInvite=$('dismiss-invite');
const inviteStatus=$('invite-status'),nativeShareButton=$('native-share');
const shareLabel=shareButton.textContent;
let inviteAttempt=0,inviteClipboardEpoch=0,inviteFeedbackTimer,nativeInvitePending=0,inviteLinkTrigger=null;
function clearInviteFeedback(){
 clearTimeout(inviteFeedbackTimer);
 if(inviteStatus){inviteStatus.textContent='';shareButton.textContent=shareLabel;}
}
function resetInviteFallback(restoreFocus=false){
 inviteAttempt++;nativeInvitePending=0;clearInviteFeedback();
 hideInviteFallback(restoreFocus);
}
function hideInviteFallback(restoreFocus=false){
 if(!inviteFallback||!inviteLink)return;
 const wasOpen=!inviteFallback.hidden,trigger=inviteLinkTrigger??shareButton;
 inviteLinkTrigger=null;
 inviteFallback.hidden=true;inviteLink.value='';
 shareButton.setAttribute('aria-expanded','false');
 nativeShareButton?.setAttribute('aria-expanded','false');
 if(restoreFocus&&wasOpen&&!trigger.hidden)trigger.focus({preventScroll:true});
}
function focusInviteLink(){inviteLink.focus({preventScroll:true});inviteLink.select();}
if(dismissInvite)dismissInvite.onclick=()=>resetInviteFallback(true);
inviteFallback?.addEventListener('keydown',event=>{
 if(event.key!=='Escape')return;
 event.preventDefault();resetInviteFallback(true);
});
function inviteUrl(room){
 const url=new URL(location.href);url.search='';url.hash='';url.searchParams.set('room',room);
 return url.href;
}
function currentInvite(s,attempt){return session===s&&inviteAttempt===attempt&&!document.hidden;}
function showInviteLink(s,url,priorFocus,trigger){
 if(!inviteFallback||!inviteLink){state('Передай другу код комнаты: '+s.room);return;}
 inviteLinkTrigger=trigger;inviteLink.value=url;inviteFallback.hidden=false;
 syncInviteHelp(snapshot?.round);
 shareButton.setAttribute('aria-expanded','true');
 nativeShareButton?.setAttribute('aria-expanded','true');
 if(document.activeElement===priorFocus||document.activeElement===trigger)focusInviteLink();
}
shareButton.onclick=async()=>{
 const s=session;
 if(!s||s.quick||s.wideTraining)return;
 clearInviteFeedback();
 const attempt=++inviteAttempt,copyEpoch=inviteClipboardEpoch,priorFocus=document.activeElement,url=inviteUrl(s.room);
 let deadline;
 const copied=await (async()=>{
  try{
   return await Promise.race([
    Promise.resolve(navigator.clipboard.writeText(url)).then(()=>true),
    new Promise(resolve=>{deadline=setTimeout(()=>resolve(false),1500);})
   ]);
  }catch{return false;}
  finally{clearTimeout(deadline);}
 })();
 if(copyEpoch!==inviteClipboardEpoch||!currentInvite(s,attempt))return;
 if(copied){
  // A retry can succeed after showing the manual link. Close only that
  // fallback, without resetting a native share still awaiting the browser.
  hideInviteFallback(inviteFallback?.contains(document.activeElement));
  if(!inviteStatus){state('Ссылка скопирована.');return;}
  inviteStatus.textContent=s.roomAccess==='password'?
   'Ссылка скопирована. Передай пароль комнаты отдельно.':'Ссылка скопирована.';
  shareButton.textContent='Скопировано';
  inviteFeedbackTimer=setTimeout(clearInviteFeedback,4000);
  return;
 }
 // Copy may be unavailable even on devices with native sharing.
 showInviteLink(s,url,priorFocus,shareButton);
};
if(nativeShareButton)nativeShareButton.onclick=async()=>{
 const s=session;
 if(!s||s.quick||s.wideTraining||nativeShareButton.hidden||nativeInvitePending||typeof navigator.share!=='function')return;
 const attempt=++inviteAttempt,priorFocus=document.activeElement,url=inviteUrl(s.room);
 nativeInvitePending=attempt;
 try{
  // Use this fresh trusted gesture, never reuse the copy gesture.
  await navigator.share({title:'Змейка.io',url});
 }catch(error){
  if(error?.name!=='AbortError'&&currentInvite(s,attempt))showInviteLink(s,url,priorFocus,nativeShareButton);
 }finally{
  if(nativeInvitePending===attempt)nativeInvitePending=0;
 }
};

$('lobby-resume-retry')?.addEventListener('click',e=>{
  if(!e.currentTarget.hidden&&!joiningRoom&&!session)void recoverAfterReload(true);
});
void recoverAfterReload();

function retireClipboardFeedback(){
 // An already requested OS write cannot be undone. Only retire the
 // feedback/selection, and never retry or touch a native share handoff.
 frameReportRevision++;inviteClipboardEpoch++;
 if(frameReportFeedback)frameReportFeedback.textContent='';
 clearInviteFeedback();
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)retireClipboardFeedback();});
addEventListener('pagehide',retireClipboardFeedback);
