// Stateless, opt-in prototype for full frames. No runtime or negotiation hooks.
export const COMPACT_SNAPSHOT_V3='deltas8-v3';
export const SNAPSHOT_V3_LIMITS=Object.freeze({players:10,food:120,body:108});

const SCALE=10;
const MIN=-32768,MAX=32767,PAIR_BYTES=4,FLAG=0x80,HEADER=1;
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const bounded=(value,max)=>Array.isArray(value)&&value.length<=max;
const BASE64=/^[A-Za-z0-9+/]*={0,2}$/;
const fitsByte=value=>value>=-127&&value<=127;
const fitsPair=(dx,dy)=>fitsByte(dx)&&fitsByte(dy);
const absBytes=count=>HEADER+count*PAIR_BYTES;

// Node can encode the same canonical bytes without spreading them through
// an intermediate JavaScript string. Keep the standard browser path too.
const base64Buffer=typeof globalThis.Buffer?.from==='function'?globalThis.Buffer:null;
function base64(bytes){
 return base64Buffer?
  base64Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength).toString('base64'):
  btoa(String.fromCharCode(...bytes));
}

function packPairs(points,maxPoints){
 if(!bounded(points,maxPoints))return null;
 const count=points.length;
 if(!count)return '';
 const data=new Int16Array(count*2);
 let offset=0,differenced=HEADER+PAIR_BYTES;
 // Validate precision and size the delta representation in one pass.
 for(let i=0;i<count;i++){
  const pair=points[i];
  if(!Array.isArray(pair)||pair.length!==2)return null;
  const nx=pair[0],ny=pair[1];
  if(!Number.isFinite(nx)||!Number.isFinite(ny))return null;
  const x=Math.round(nx*SCALE),y=Math.round(ny*SCALE);
  if(x<MIN||x>MAX||y<MIN||y>MAX||x/SCALE!==nx||y/SCALE!==ny)return null;
  if(offset)differenced+=fitsPair(x-data[offset-2],y-data[offset-1])?2:1+PAIR_BYTES;
  data[offset++]=x;data[offset++]=y;
 }
 const whole=absBytes(count),delta=differenced<whole;
 const bytes=new Uint8Array(delta?differenced:whole);
 bytes[0]=(delta?FLAG:0)|count;
 offset=HEADER;
 for(let i=0;i<data.length;i+=2){
  const x=data[i],y=data[i+1];
  if(delta&&i){
   const dx=x-data[i-2],dy=y-data[i-1];
   if(fitsPair(dx,dy)){bytes[offset++]=dx;bytes[offset++]=dy;continue;}
   bytes[offset++]=FLAG;
  }
  bytes[offset++]=x;bytes[offset++]=x>>8;
  bytes[offset++]=y;bytes[offset++]=y>>8;
 }
 return base64(bytes);
}

// Other opt-ins do not select V3. Unrepresentable coordinates or source
// counts use one entirely unmodified legacy frame, not mixed fields.
export function encodeSnapshot(frame,requestedWire){
 if(requestedWire!==COMPACT_SNAPSHOT_V3)return frame;
 if(!record(frame)||own(frame,'wire'))throw RangeError('invalid_snapshot_source');
 const {players:limit,food:foodLimit,body:bodyLimit}=SNAPSHOT_V3_LIMITS;
 if(!bounded(frame.players,limit))return frame;
 const food=packPairs(frame.food,foodLimit);
 if(food===null)return frame;
 const players=[];
 for(const player of frame.players){
  if(!record(player))return frame;
  const body=packPairs(player.body,bodyLimit);
  if(body===null)return frame;
  players.push({...player,body});
 }
 return {...frame,wire:COMPACT_SNAPSHOT_V3,food,players};
}

function unpackPairs(encoded,maxPoints){
 const maxBytes=absBytes(maxPoints);
 if(typeof encoded!=='string'||encoded.length>4*Math.ceil(maxBytes/3))throw RangeError('snapshot_v3_points_limit');
 if(encoded==='')return [];
 if(encoded.length%4!==0||!BASE64.test(encoded))throw RangeError('snapshot_v3_base64');
 let bytes;
 try{bytes=atob(encoded);}catch{throw RangeError('snapshot_v3_base64');}
 if(btoa(bytes)!==encoded)throw RangeError('snapshot_v3_base64');
 if(bytes.length>maxBytes)throw RangeError('snapshot_v3_points_limit');
 const header=bytes.charCodeAt(0),count=header&127,delta=!!(header&FLAG),whole=absBytes(count);
 if(!count||count>maxPoints)throw RangeError('snapshot_v3_points_limit');
 if(delta?bytes.length>=whole||bytes.length<HEADER+PAIR_BYTES+2*(count-1):bytes.length!==whole)
  throw RangeError('snapshot_v3_points_length');
 const points=new Array(count);
 const signed16=i=>((bytes.charCodeAt(i)|(bytes.charCodeAt(i+1)<<8))<<16)>>16;
 const signed8=n=>n<128?n:n-256;
 let offset=HEADER,x=0,y=0,alternative=HEADER+PAIR_BYTES;
 for(let i=0;i<count;i++){
  const prevX=x,prevY=y;
  const escaped=delta&&i>0&&bytes.charCodeAt(offset)===FLAG;
  if(!delta||!i||escaped){
   if(escaped)offset++;
   if(offset+PAIR_BYTES>bytes.length)throw RangeError('snapshot_v3_points_length');
   x=signed16(offset);y=signed16(offset+2);offset+=PAIR_BYTES;
   if(i){
    const fits=fitsPair(x-prevX,y-prevY);
    if(escaped&&fits)throw RangeError('snapshot_v3_noncanonical');
    alternative+=fits?2:1+PAIR_BYTES;
   }
  }else{
   if(offset+2>bytes.length)throw RangeError('snapshot_v3_points_length');
   x+=signed8(bytes.charCodeAt(offset++));
   const dy=signed8(bytes.charCodeAt(offset++));
   if(!fitsByte(dy)||x<MIN||x>MAX)throw RangeError('snapshot_v3_delta_range');
   y+=dy;
   if(y<MIN||y>MAX)throw RangeError('snapshot_v3_delta_range');
  }
  points[i]=[x/SCALE,y/SCALE];
 }
 if(offset!==bytes.length)throw RangeError('snapshot_v3_points_length');
 if(!delta&&alternative<whole)throw RangeError('snapshot_v3_noncanonical');
 return points;
}

export function decodeSnapshot(frame){
 if(!record(frame))throw RangeError('invalid_snapshot_frame');
 if(!own(frame,'wire'))return frame;
 if(frame.wire!==COMPACT_SNAPSHOT_V3)throw RangeError('unknown_snapshot_wire');
 const {players:limit,food:foodLimit,body:bodyLimit}=SNAPSHOT_V3_LIMITS;
 if(!bounded(frame.players,limit))throw RangeError('snapshot_v3_players_limit');
 const {wire,...base}=frame;
 const food=unpackPairs(frame.food,foodLimit);
 const players=Array.from(frame.players,player=>{
  if(!record(player))throw RangeError('snapshot_v3_player_shape');
  return {...player,body:unpackPairs(player.body,bodyLimit)};
 });
 return {...base,food,players};
}
