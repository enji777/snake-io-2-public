// Derive short audio cues from accepted server snapshots, never from prediction.
// One previous projection plus a bounded set of recently observed finals.
const empty=Object.freeze([]);
const phases=Object.freeze({waiting:0,countdown:1,active:2,settling:3,finished:4});
const maxGapMs=400, maxTickGap=10, recentFinalLimit=64;
const roomId=/^[A-Z0-9]{6}$/u, seatId=/^[A-Za-z0-9_-]{1,32}$/u;
const nonnegativeInt=value=>Number.isSafeInteger(value)&&value>=0;
const seconds=round=>round?.phase==='countdown'&&Number.isFinite(round.leftMs)&&round.leftMs>0
 ?Math.ceil(round.leftMs/1000):0;
const ranked=(round,id)=>Array.isArray(round.ranking)&&round.ranking.some(row=>row?.id===id);

export function createAudioEvents(){
 let previous=null;
 const finals=new Set();
 function rememberFinal(key){
  if(finals.has(key))return false;
  finals.add(key);
  if(finals.size>recentFinalLimit)finals.delete(finals.values().next().value);
  return true;
 }

 function observe(snapshot,session,at=performance.now()){
  const tick=snapshot?.tick;
  const room=session?.room,id=session?.id;
  if(typeof room!=='string'||!roomId.test(room)||typeof id!=='string'||!seatId.test(id)||
     !nonnegativeInt(tick)||!Number.isFinite(at)||at<0||
     !Array.isArray(snapshot.players))return empty;
  const round=snapshot.round??null;
  if(round===null?session.mode==='timed':session.mode==='sandbox'||
     !nonnegativeInt(round.number)||!Object.prototype.hasOwnProperty.call(phases,round.phase))return empty;
  const number=round?.number??null,phase=round?.phase??null;
  const sameSeat=previous&&previous.room===room&&previous.id===id;
  const last=sameSeat&&(previous.number===null)===(number===null)?previous:null;
  if(last&&(tick<last.tick||at<last.at||number!==null&&number<last.number||
    number===last.number&&phase!==null&&phases[phase]<phases[last.phase]))return empty;
  // Settling may resolve without advancing the simulation clock. Accept a
  // forward phase/round transition at that tick, but never replay equal state.
  if(last&&tick===last.tick&&number===last.number&&phase===last.phase)return empty;

  const found=snapshot.players.find(player=>player?.id===id);
  const own=found&&typeof found.alive==='boolean'&&typeof found.boost==='boolean'&&nonnegativeInt(found.score)
    ?{alive:found.alive,boost:found.boost,score:found.score}:null;
  const countdown=seconds(round);
  previous={room,id,tick,at,number,phase,own,countdown};
  let finalKey=null;
  if(phase==='finished'&&number>0&&ranked(round,id)){
    const key=room+'/'+id+'/'+number;
    if(rememberFinal(key))finalKey=key;
  }
  if(!last)return empty;

  const cues=[];
  if(own?.alive&&countdown>0&&(number!==last.number||last.phase!=='countdown'||
     (last.countdown>countdown)))cues.push(['countdown']);

  const sameRound=number===last.number;
  const tickGap=tick-last.tick;
  const fresh=sameRound&&tickGap>0&&tickGap<=maxTickGap&&at-last.at<=maxGapMs;
  const fromPlay=last.phase===null||last.phase==='active';
  const stillPlaying=phase===null||phase==='active';
  if(fresh&&own&&last.own?.alive&&fromPlay){
    if(own.alive&&stillPlaying&&own.score>=last.own.score){
      if(own.score>last.own.score)cues.push(['food']);
      if(own.boost&&!last.own.boost)cues.push(['boost']);
    }else if(!own.alive&&(stillPlaying||phase==='settling'||phase==='finished'))cues.push(['death']);
  }
  if(finalKey&&sameRound&&(last.phase==='active'||last.phase==='settling'))cues.push(['final',finalKey]);
  return cues.length?cues:empty;
 }

 // Rebaseline after reconnect/visibility changes. Retained dedupe memory still
 // suppresses previously observed finals if the last state reappears.
 return {observe,reset(){previous=null;}};
}
