import {DEMO_ACCOUNT_PROFILE} from '../account-economy-profile.mjs';
export const STARTER_PROFILE_MISMATCH='account_economy_profile_mismatch';

// Call inside the same transaction as account creation. The schema-owner
// recorder takes the exclusive form of this lock before changing the profile.
export async function assertPostgresStarterProfile(client,expected){
 await client.query('SELECT pg_advisory_xact_lock_shared(1397637451,20261205)');
 const {rows:[state]}=await client.query(
  "SELECT to_regclass('snake_lab.account_economy_config_v1') IS NOT NULL AS present");
 if(state?.present===false&&expected===DEMO_ACCOUNT_PROFILE)return;
 if(state?.present!==true)throw Error(STARTER_PROFILE_MISMATCH);
 const {rows:[configured]}=await client.query('SELECT snake_lab.account_economy_selected_v1() AS profile');
 if(configured?.profile!==expected)throw Error(STARTER_PROFILE_MISMATCH);
}
