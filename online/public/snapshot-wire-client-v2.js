import {COMPACT_SNAPSHOT_V3,decodeSnapshot as decodeV3} from './snapshot-wire-v3.js';
import {COMPACT_SNAPSHOT_V2,SNAPSHOT_WIRE_HEADER,SNAPSHOT_V2_LIMITS,decodeSnapshot} from './snapshot-wire-v2.js';

const phases=new Set(['waiting','countdown','active','settling','finished']);
const finalCauses=new Set(['time','eliminated']);
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const counter=x=>Number.isSafeInteger(x)&&x>=0;
const id=x=>typeof x==='string'&&x.length>0&&x.length<=80;
const optional=(v,ok)=>v===undefined||ok(v);
const boolean=x=>typeof x==='boolean';
const dimension=x=>Number.isSafeInteger(x)&&x>0&&x<=32767;
// Current simulation crosses the wall by at most one tick before marking
// the snake dead. The margin is deliberately wider, not a clamp.
const head=(x,extent)=>Number.isFinite(x)&&x>=-32&&x<=extent+32&&Math.round(x*10)/10===x;
const uniqueIds=rows=>new Set(rows.map(row=>row.id)).size===rows.length;

function validRound(r,training){
 if(!record(r)||!phases.has(r.phase)||!counter(r.number)||r.training!==training||
    !(r.host===null||id(r.host))||!counter(r.leftMs)||!Array.isArray(r.ranking)||
    r.ranking.length>SNAPSHOT_V2_LIMITS.players)return false;
 const running=r.phase==='countdown'||r.phase==='active';
 if(!running&&r.leftMs!==0)return false;
 if(r.phase!=='finished')return r.cause===null&&r.ranking.length===0;
 if(!finalCauses.has(r.cause))return false;
 return r.ranking.every(row=>record(row)&&id(row.id)&&typeof row.nick==='string'&&
  counter(row.score)&&Number.isSafeInteger(row.rank)&&row.rank>=1&&row.rank<=r.ranking.length&&
  optional(row.bot,boolean)&&optional(row.disconnectReason,v=>v==='disconnect_timeout'))&&uniqueIds(r.ranking);
}

function validTaggedRendererFrame(frame,expectedMode){
 if(!['night','ice'].includes(frame.arena)||!boolean(frame.training)||!record(frame.world)||
    !dimension(frame.world.width)||!dimension(frame.world.height))return false;
 const hasRound=Object.prototype.hasOwnProperty.call(frame,'round');
 if((expectedMode==='timed'&&!hasRound)||(expectedMode==='sandbox'&&hasRound))return false;
 if(hasRound&&!validRound(frame.round,frame.training))return false;
 const {width,height}=frame.world;
 // decodeSnapshot already verified packed body/food pair shape, count and
 // finite signed coordinates. Do not iterate every segment a second time.
 return frame.players.every(p=>record(p)&&id(p.id)&&typeof p.nick==='string'&&
  typeof p.color==='string'&&/^#[a-f0-9]{6}$/i.test(p.color)&&
  boolean(p.alive)&&boolean(p.shield)&&boolean(p.boost)&&optional(p.bot,boolean)&&
  optional(p.skin,v=>typeof v==='string')&&counter(p.score)&&counter(p.ack)&&counter(p.bodySerial)&&
  head(p.x,width)&&head(p.y,height)&&Number.isFinite(p.heading)&&Number.isFinite(p.turn)&&
  (frame.arena==='ice'?Number.isFinite(p.spin):optional(p.spin,Number.isFinite)))&&uniqueIds(frame.players);
}

// Per experimental page, not persisted in URL storage/cookies or seat state.
export function createSnapshotWireSelection(format=COMPACT_SNAPSHOT_V2){
 const decode=format===COMPACT_SNAPSHOT_V3?decodeV3:decodeSnapshot;
 let offer=true;
 const taggedFrames=new WeakSet();
 return {
  receivedKind(frame){return taggedFrames.has(frame)?format:'ordinary';},
  streamHeaders(headers){
   return offer?{...headers,[SNAPSHOT_WIRE_HEADER]:format}:headers;
  },
  decodeData(text,expectedMode){
   try{
    const frame=JSON.parse(text);
    const tagged=record(frame)&&Object.prototype.hasOwnProperty.call(frame,'wire');
    if(!offer&&tagged)throw new RangeError('unexpected_snapshot_wire');
    const decoded=decode(frame);
    if(!counter(decoded.tick)||!Array.isArray(decoded.food)||
       !Array.isArray(decoded.players)||decoded.players.some(p=>!p||typeof p.id!=='string'||!Array.isArray(p.body))||
       (tagged&&!validTaggedRendererFrame(decoded,expectedMode)))
      throw new RangeError('invalid_snapshot_frame');
    if(tagged)taggedFrames.add(decoded);
    return decoded;
   }catch(error){offer=false;throw error;}
  }
 };
}
