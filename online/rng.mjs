import {randomBytes} from 'node:crypto';

// Only simulation uses this seeded source. Room codes and tokens still use crypto.
export const freshRoundSeed=()=>randomBytes(4).readUInt32LE();
export function roundRandom(seed){
  let x=seed>>>0;
  return ()=>{
    x=(x+0x6d2b79f5)>>>0;
    let z=x;
    z=Math.imul(z^z>>>15,z|1);
    z^=z+Math.imul(z^z>>>7,z|61);
    return ((z^z>>>14)>>>0)/4294967296;
  };
}
