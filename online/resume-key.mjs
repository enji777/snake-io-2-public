import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
const ROOM=/^[A-HJ-NP-Z2-9]{6}$/u,SEAT=/^[A-Za-z0-9_-]{12}$/u,KEY=/^[A-Za-z0-9_-]{43}$/u;
export const RESUME_COOKIE_LIFE_SECONDS=75;
export const RESUME_REFRESH_MS=10000;
const name=id=>'snake_resume_'+id;
const hash=key=>createHash('sha256').update(key).digest();

export function newResumeKey(){
 return randomBytes(32).toString('base64url');
}

export function resumeCookie({room,seat,key,secure=false}){
 if(!ROOM.test(room)||!SEAT.test(seat)||!KEY.test(key))throw new RangeError('invalid_resume_binding');
 return name(seat)+'='+key+'; Path=/room/'+room+'; Max-Age='+RESUME_COOKIE_LIFE_SECONDS+
        '; HttpOnly; SameSite=Strict'+(secure?'; Secure':'');
}

export function matchingResumeCookie(header,seat,expected){
 if(!SEAT.test(seat)||!Buffer.isBuffer(expected)||expected.length!==32||typeof header!=='string')return null;
 const matches=header.split(';').map(s=>s.trim()).filter(s=>s.startsWith(name(seat)+'='));
 if(matches.length!==1)return null;
 const key=matches[0].slice(name(seat).length+1);
 if(!KEY.test(key)||!timingSafeEqual(hash(key),expected))return null;
 return key;
}

export function resumeKeyDigest(key){
 if(!KEY.test(key))throw new RangeError('invalid_resume_key');
 return hash(key);
}
