export const DEMO_ACCOUNT_PROFILE='demo-v1';
export const PUBLIC_ACCOUNT_PROFILE='public-v1';

const demo=Object.freeze({name:DEMO_ACCOUNT_PROFILE,starterBalance:100});
const release=Object.freeze({name:PUBLIC_ACCOUNT_PROFILE,starterBalance:0});

export function resolveAccountEconomyProfile(name=DEMO_ACCOUNT_PROFILE){
 if(name===DEMO_ACCOUNT_PROFILE)return demo;
 if(name===PUBLIC_ACCOUNT_PROFILE)return release;
 throw Error('unknown_account_economy_profile');
}

export function requireDemoAccountEconomyProfile(name){
 const profile=resolveAccountEconomyProfile(name);
 if(profile!==demo)throw Error('public_account_profile_requires_durable_postgres');
 return profile;
}
