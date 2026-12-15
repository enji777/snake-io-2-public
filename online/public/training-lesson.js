// A local guide only. Learning this progression never gates play or rewards.
const phases={waiting:0,countdown:1,active:2,settling:3,finished:4};
const nonnegativeInt=value=>Number.isSafeInteger(value)&&value>=0;
const signedAngle=value=>Number.isFinite(value)&&Math.abs(value)<=Math.PI;
const angleGap=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
const turnTargetTolerance=.015;
const minimumHeadingMotion=.055;

export function makeTrainingLesson(){
 let stage=null, round=null, phase=null, previous=null, attempt=null, highestAck=-1;
 let boostAttempt=null;

 function interrupt(){
  previous=null;
  attempt=null;boostAttempt=null;
 }
 function stop(){
  stage=null;
  round=null;
  phase=null;
  highestAck=-1;
  interrupt();
 }
 function start(){
  stop();
  stage='turn';
 }
 function markTurn({seq,angle}={}){
  if(stage!=='turn'||!previous||!nonnegativeInt(seq)||
     seq<=highestAck||!signedAngle(angle)||attempt&&seq<=attempt.seq)return;
  // Retain the heading when this target was chosen. The same target often
  // goes out more than once while movement keys/pointer are held.
  if(attempt&&angleGap(attempt.angle,angle)<=turnTargetTolerance)return;
  attempt={seq,angle,heading:previous.heading};
 }
 function markBoost({seq,boost}={}){
  if(stage!=='boost'||!previous||!nonnegativeInt(seq)||seq<=highestAck)return;
  if(boost===true){
   boostAttempt={press:seq,seen:false,release:null};
  }else if(boost===false&&boostAttempt&&seq>boostAttempt.press)boostAttempt.release=seq;
 }
 function observe(sample){
  if(!stage||!sample||!nonnegativeInt(sample.round)||
     !Object.prototype.hasOwnProperty.call(phases,sample.phase))return;
  const {round:observedRound,phase:observedPhase,alive,ack,turn,heading,score,boost}=sample;
  if(round!==null&&(observedRound<round||
      (observedRound===round&&phases[observedPhase]<phases[phase])))return;
  if(observedRound!==round){
   round=observedRound;
   highestAck=-1;
   interrupt();
  }
  phase=observedPhase;
  if(phase!=='active'||round===0||alive!==true||!nonnegativeInt(ack)||
     !signedAngle(turn)||!Number.isFinite(heading)||!nonnegativeInt(score)||typeof boost!=='boolean'){
   interrupt();
   return;
  }
  if(ack<highestAck||(previous&&score<previous.score))return;
  highestAck=ack;
  const prior=previous;
  previous={heading,score,boost};
  if(!prior)return;
  if(stage==='turn'){
   if(!attempt||ack<attempt.seq||angleGap(turn,attempt.angle)>turnTargetTolerance)return;
   const progress=angleGap(attempt.heading,attempt.angle)-angleGap(heading,attempt.angle);
   // A resend or an acknowledged angle without real steering isn't a turn.
   // Check both the cumulative movement and direction towards the target.
   if(progress>=minimumHeadingMotion&&angleGap(prior.heading,heading)>0.001){
    stage='food';
    attempt=null;
   }
  }else if(stage==='food'){
   if(score>prior.score)stage='boost';
  }else if(stage==='boost'&&boostAttempt){
   const {press,seen,release}=boostAttempt;
   if(ack>=press&&boost===true&&(release===null||ack<release))boostAttempt.seen=true;
   else if(release!==null&&ack>=release&&boost===false){
    if(seen)stage='hazard';
    boostAttempt=null;
   }
  }
 }
 function finish(){
  if(stage==='hazard')stop();
 }

 return {start,stop,interrupt,markTurn,markBoost,observe,finish,skip:stop,step:()=>stage,boostHeld:()=>boostAttempt?.seen===true};
}
