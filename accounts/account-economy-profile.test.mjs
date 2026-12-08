import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAccountEconomyProfile} from './account-economy-profile.mjs';
import {createAccounts} from './accounts.mjs';
import {makePostgresAccounts} from './postgres-lab/postgres-accounts.mjs';

test('named economy profiles default to demo and cannot enable public on a non-durable adapter',()=>{
 assert.deepEqual(resolveAccountEconomyProfile(),{name:'demo-v1',starterBalance:100});
 assert.deepEqual(resolveAccountEconomyProfile('public-v1'),{name:'public-v1',starterBalance:0});
 for(const value of ['public',null,true,100])assert.throws(()=>resolveAccountEconomyProfile(value),/unknown_account_economy_profile/);
 assert.throws(()=>createAccounts({accountEconomyProfile:'public-v1'}),/public_account_profile_requires_durable_postgres/);
 assert.throws(()=>makePostgresAccounts(null,{accountEconomyProfile:'public-v1'}),/public_account_profile_requires_durable_postgres/);
});
