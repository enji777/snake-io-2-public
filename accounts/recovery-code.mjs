import {createHash,randomBytes} from 'node:crypto';

export const RECOVERY_CODE_COUNT=10;
const CODE_BYTES=16;
const MAX_DRAWS=32;
const MAX_PADDING=8;
const HEX_FORM=/^[0-9A-Fa-f]{32}$/;
const GROUPED_FORM=/^[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{8}){3}$/;
const DOMAIN=Buffer.from('snake-account-recovery:v1\0','ascii');
const positiveInt=value=>Number.isSafeInteger(value)&&value>0;

export function canonicalRecoveryCode(value){
 if(typeof value!=='string'||value.length<32||value.length>35+MAX_PADDING||/[^0-9A-Fa-f -]/.test(value))return null;
 const stripped=value.replace(/^ +| +$/g,'');
 if(value.length-stripped.length>MAX_PADDING)return null;
 if(HEX_FORM.test(stripped))return stripped.toLowerCase();
 if(GROUPED_FORM.test(stripped))return stripped.replaceAll('-','').toLowerCase();
 return null;
}

export function generateRecoveryCodes(){
 const seen=new Set(),codes=[];
 for(let attempt=0;attempt<MAX_DRAWS&&codes.length<RECOVERY_CODE_COUNT;attempt++){
  const bytes=randomBytes(CODE_BYTES);
  let hex;
  try{hex=bytes.toString('hex').toUpperCase();}
  finally{bytes.fill(0);}
  if(seen.has(hex))continue; // CSPRNG draws are independent; never issue a duplicate.
  seen.add(hex);
  codes.push(hex.match(/.{8}/g).join('-'));
 }
 if(codes.length!==RECOVERY_CODE_COUNT)throw Error('recovery_code_generation_failed');
 return codes;
}

export function recoveryCodeDigest(accountId,generation,value){
 if(!positiveInt(accountId)||!positiveInt(generation))return null;
 const canonical=canonicalRecoveryCode(value);
 if(canonical===null)return null;
 const frame=Buffer.alloc(16);
 frame.writeBigUInt64BE(BigInt(accountId),0);
 frame.writeBigUInt64BE(BigInt(generation),8);
 const bytes=Buffer.from(canonical,'hex');
 try{return createHash('sha256').update(DOMAIN).update(frame).update(bytes).digest('hex');}
 finally{bytes.fill(0);}
}
