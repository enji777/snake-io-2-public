// Pure browser/Node codec for full snapshots. No transport hooks or state.
export const COMPACT_SNAPSHOT_V2='pairs16-v2';
export const SNAPSHOT_WIRE_HEADER='x-snake-snapshot';
export const SNAPSHOT_V2_LIMITS=Object.freeze({players:10,food:120,body:108});

const SCALE=10;
const MIN=-32768,MAX=32767,PAIR_BYTES=4;
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const bounded=(values,max)=>Array.isArray(values)&&values.length<=max;
const BASE64=/^[A-Za-z0-9+/]*={0,2}$/;

function packPairs(points,maxPoints){
 if(!bounded(points,maxPoints))return null;
 const bytes=new Uint8Array(points.length*PAIR_BYTES);
 let offset=0;
 for(const pair of points){
  if(!Array.isArray(pair)||pair.length!==2)return null;
  for(const n of pair){
   if(!Number.isFinite(n))return null;
   const q=Math.round(n*SCALE);
   if(q<MIN||q>MAX||q/SCALE!==n)return null;
   bytes[offset++]=q&255;
   bytes[offset++]=(q>>8)&255;
  }
 }
 return btoa(String.fromCharCode(...bytes));
}

// Caller passes the opted-in request token verbatim. Absent or unknown
// versions use the original legacy frame, as does any unrepresentable
// coordinate. The fallback is one whole frame, never mixed fields.
export function encodeSnapshot(frame,requestedWire){
 if(requestedWire!==COMPACT_SNAPSHOT_V2)return frame;
 if(!record(frame)||own(frame,'wire'))throw new RangeError('invalid_snapshot_source');
 const {players:limit,food:foodLimit,body:bodyLimit}=SNAPSHOT_V2_LIMITS;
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
 return {...frame,wire:COMPACT_SNAPSHOT_V2,food,players};
}

function unpackPairs(encoded,maxPoints){
 if(typeof encoded!=='string'||encoded.length>4*Math.ceil(maxPoints*PAIR_BYTES/3))
  throw new RangeError('snapshot_v2_points_limit');
 if(encoded.length%4!==0||!BASE64.test(encoded))
  throw new RangeError('snapshot_v2_base64');
 let bytes;
 try{bytes=atob(encoded);}catch{throw new RangeError('snapshot_v2_base64');}
 if(btoa(bytes)!==encoded)throw new RangeError('snapshot_v2_base64');
 const count=bytes.length/PAIR_BYTES;
 if(!Number.isInteger(count)||count>maxPoints)throw new RangeError('snapshot_v2_points_length');
 const component=i=>{
  const n=bytes.charCodeAt(i)|(bytes.charCodeAt(i+1)<<8);
  return ((n<<16)>>16)/SCALE;
 };
 const points=new Array(count);
 for(let i=0,offset=0;i<count;i++,offset+=PAIR_BYTES)
  points[i]=[component(offset),component(offset+2)];
 return points;
}

// Legacy JSON remains accepted even after requesting v2. Tagged unknown or
// invalid packets must be dropped; reconnect without opt-in, not guessed.
export function decodeSnapshot(frame){
 if(!record(frame))throw new RangeError('invalid_snapshot_frame');
 if(!own(frame,'wire'))return frame;
 if(frame.wire!==COMPACT_SNAPSHOT_V2)throw new RangeError('unknown_snapshot_wire');
 const {players:limit,food:foodLimit,body:bodyLimit}=SNAPSHOT_V2_LIMITS;
 if(!bounded(frame.players,limit))throw new RangeError('snapshot_v2_players_limit');
 const {wire,...base}=frame;
 const food=unpackPairs(frame.food,foodLimit);
 const players=Array.from(frame.players,player=>{
  if(!record(player))throw new RangeError('snapshot_v2_player_shape');
  return {...player,body:unpackPairs(player.body,bodyLimit)};
 });
 return {...base,food,players};
}
