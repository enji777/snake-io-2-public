import test from 'node:test';
import assert from 'node:assert/strict';
import {newResumeKey,resumeCookie,matchingResumeCookie,resumeKeyDigest} from '../resume-key.mjs';
test('the resume secret is separate, restricted to its room and cannot match another seat cookie',()=>{
 const key=newResumeKey(),seat='abcdefghijkl',other='mnopqrstuvwx',room='ABCDEF';
 const digest=resumeKeyDigest(key),cookie=resumeCookie({key,seat,room,secure:true});
 assert.match(cookie,/Path=\/room\/ABCDEF; Max-Age=75; HttpOnly; SameSite=Strict; Secure$/);
 const pair=cookie.split(';',1)[0];
 assert.equal(matchingResumeCookie('unrelated=x; '+pair,seat,digest),key);
 assert.equal(matchingResumeCookie(pair,other,digest),null);
 assert.equal(matchingResumeCookie(pair,seat,resumeKeyDigest(newResumeKey())),null);
 assert.equal(matchingResumeCookie(pair+'; '+pair,seat,digest),null);
 assert.throws(()=>resumeCookie({key,seat,room:'../../'}),RangeError);
});
