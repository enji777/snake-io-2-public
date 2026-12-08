import {DAILY_REWARD_POLICY,validDailyRewardRequest,validRewardFinish} from './economy-policy.mjs';
export {DAILY_REWARD_POLICY};
const PURCHASE_ID = /^[a-zA-Z0-9_-]{8,80}$/;

export function canonicalFinal({matchId,arena,cause,ranking,awards,rewardPolicy,finishedAt}) {
  if(typeof matchId!=='string'||!PURCHASE_ID.test(matchId)||
     !['night','ice'].includes(arena)||!['time','eliminated'].includes(cause)||
     (rewardPolicy!==undefined&&rewardPolicy!==DAILY_REWARD_POLICY)||
     (rewardPolicy!==undefined&&!validRewardFinish(finishedAt))||
     (rewardPolicy===undefined&&finishedAt!==undefined)||
     !Array.isArray(ranking)||!ranking.length||ranking.some(row=>row?.disconnectReason!==undefined&&row.disconnectReason!=='disconnect_timeout')||!Array.isArray(awards)||
     new Set(awards.map(a=>a.userId)).size!==awards.length||
     awards.some(({userId,coins,seat})=>!Number.isSafeInteger(userId)||userId<1||
        (rewardPolicy===undefined?(!Number.isSafeInteger(coins)||coins<1||coins>500):!validDailyRewardRequest(coins))||
        (seat!==undefined&&(typeof seat!=='string'||!ranking.some(row=>row.id===seat))))||
     new Set(awards.filter(a=>a.seat!==undefined).map(a=>a.seat)).size!==awards.filter(a=>a.seat!==undefined).length)throw new RangeError('invalid_match_final');
  return JSON.stringify({
    arena,cause,...(rewardPolicy===undefined?{}:{rewardPolicy,finishedAt}),ranking:ranking.map(({id,nick,score,rank,disconnectReason})=>({id,nick,score,rank,...(disconnectReason?{disconnectReason}:{})})),
    awards:awards.map(({userId,coins,seat})=>({userId,coins,...(seat===undefined?{}:{seat})})).sort((a,b)=>a.userId-b.userId)
  });
}
