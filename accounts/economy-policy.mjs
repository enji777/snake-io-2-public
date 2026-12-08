// Shared pure contract for daily-cap-v1. No storage, clock or profile selection.
export const DAILY_REWARD_POLICY='daily-cap-v1';
export const DAILY_REWARD_PER_MATCH=10;
export const DAILY_REWARD_LIMIT=50;
const LAST_FINISH_MS=253402300799999; // 9999-12-31T23:59:59.999Z

export function validRewardFinish(finishedAt){
 return Number.isSafeInteger(finishedAt)&&finishedAt>=0&&finishedAt<=LAST_FINISH_MS;
}

export function validDailyRewardRequest(coins){
 return Number.isSafeInteger(coins)&&coins>=1&&coins<=DAILY_REWARD_PER_MATCH;
}

export function rewardUtcDay(finishedAt){
 if(!validRewardFinish(finishedAt))throw new RangeError('invalid_reward_finish_time');
 return new Date(finishedAt).toISOString().slice(0,10);
}

// alreadyCredited is the persisted sum of positive eligible match credits for
// this account and earnedDay, read while holding the wallet/settlement lock. Never
// substitute account balance, all-time earnings, or sums by settlement date.
export function allocateDailyReward({finishedAt,requestedCoins,alreadyCredited}){
 const earnedDay=rewardUtcDay(finishedAt);
 if(!validDailyRewardRequest(requestedCoins))throw new RangeError('invalid_daily_reward_request');
 if(!Number.isSafeInteger(alreadyCredited)||alreadyCredited<0)throw new RangeError('invalid_daily_reward_credited');
 const coins=Math.min(requestedCoins,Math.max(0,DAILY_REWARD_LIMIT-alreadyCredited));
 return {earnedDay,coins,reason:coins===0?'daily_cap':'paid'};
}
