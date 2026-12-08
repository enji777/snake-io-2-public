// A match receipt is economic only for a normal timed room. Do not inspect
// request data: quick is also represented by a timed round on the wire.
export function isRewardRoom(room){
 return Boolean(room.round && !room.quick && !room.training);
}

// The roster must already have been chosen by the simulation. accountBySeat is
// the result of live server-side account/session checks, not player input.
export function eligibleSeats(room, roster, accountBySeat){
 const seats=new Map(),claimed=new Set();
 if(!isRewardRoom(room))return seats;
 for(const {id:seat} of roster){
  const account=accountBySeat.get(seat);
  if(account==null||claimed.has(account))continue;
  claimed.add(account);seats.set(seat,account);
 }
 return seats;
}
