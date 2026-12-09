import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {TICK_MS} from './round.mjs';

const derive=promisify(scrypt);
export const roomAccessKinds=new Set(['code','open','password']);
export const validRoomPassword=value=>typeof value==='string'&&value.length>=6&&value.length<=64&&
 value.isWellFormed()&&!/[\p{Cc}]/u.test(value);

// null means invalid, while a trim-to-empty string means no custom name.
export function parseRoomName(value){
 if(typeof value!=='string'||!value.isWellFormed()||/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))return null;
 const name=value.trim();
 return Array.from(name).length<=32?name:null;
}

// Passwords exist only in the POST body. Keep a salted verifier in a
// separate WeakMap and cap concurrent expensive work per game process.
export function makeRoomPasswords(){
 const records=new WeakMap();
 let work=0;
 async function key(password,salt){
  if(work>=4)throw 503;
  work++;
  try{return await derive(password,salt,32);}
  finally{work--;}
 }
 return {
  async prepare(password){
   const salt=randomBytes(16);
   return {salt,hash:await key(password,salt)};
  },
  set:(room,record)=>records.set(room,record),
  async matches(room,password){
   const record=records.get(room);
   return Boolean(record&&validRoomPassword(password)&&timingSafeEqual(record.hash,await key(password,record.salt)));
  }
 };
}
export function directoryRows(rooms,capacity){
 const rows=[];
 for(const room of rooms.values()){
  if(room.directoryAccess!=='open'&&room.directoryAccess!=='password')continue;
  const host=room.players.values().next().value;
  if(!host)continue;
  const roundStage=room.pendingFinal?'finishing':room.starting||room.round?.phase==='countdown'?'starting':
   room.round?.phase==='active'?'playing':null;
  const phase=roundStage?'busy':room.players.size>=capacity?'full':'joinable';
  const durationMs=(room.round?.lengthTicks??0)*TICK_MS;
  rows.push({code:room.code,host:host.nick,arena:room.arena,mode:room.round?'timed':'sandbox',
   ...(!room.round&&room.rulesV2===true?{rules:'v2'}:{}),
   ...(Number.isSafeInteger(durationMs)&&durationMs>0&&durationMs<=86_400_000?{roundDurationMs:durationMs}:{}),
   players:room.players.size,capacity,locked:room.directoryAccess==='password',phase,...(roundStage?{roundStage}:{}),...(room.name?{name:room.name}:{}),
   ...(phase==='busy'&&!room.starting&&room.players.size<capacity?{canQueueNext:true}:{})});
 }
 const priority=row=>row.phase==='joinable'?2:row.canQueueNext?1:0;
 return rows.sort((a,b)=>priority(b)-priority(a));
}
