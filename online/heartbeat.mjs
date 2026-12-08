import {randomBytes} from 'node:crypto';
export const HEARTBEAT_INTERVAL_MS=880;
export const HEARTBEAT_DEADLINE_MS=3000;
const token=()=>randomBytes(12).toString('base64url');

export function streamHeartbeat(now,{newProof=token}={}){
 let lastAck=now, nextProbe=now;
 const outstanding=new Map();
 return {
  expired(at){return at-lastAck>=HEARTBEAT_DEADLINE_MS;},
  issue(at){
   if(at<nextProbe||this.expired(at))return null;
   nextProbe=at+HEARTBEAT_INTERVAL_MS;
   // At most the recent window of probes; each proof is specific to this stream.
   for(const [proof,issued] of outstanding)if(at-issued>=HEARTBEAT_DEADLINE_MS)outstanding.delete(proof);
   const proof=newProof();outstanding.set(proof,at);return proof;
  },
  acknowledge(proof,at){
   if(typeof proof!=='string'||!/^[A-Za-z0-9_-]{16}$/.test(proof)||this.expired(at))return false;
   const issued=outstanding.get(proof);
   if(issued===undefined||at-issued>=HEARTBEAT_DEADLINE_MS)return false;
   for(const [key,created] of outstanding)if(created<=issued)outstanding.delete(key);
   lastAck=at;return true;
  }
 };
}
