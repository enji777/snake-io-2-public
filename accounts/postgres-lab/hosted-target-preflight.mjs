import {resolveAccountEconomyProfile} from '../account-economy-profile.mjs';
import {assertPostgresStarterProfile} from './account-economy-fence.mjs';

// The caller owns a fresh, directly connected runtime client and applies a
// bounded connection/query deadline and verified TLS before calling this.
// This check never opens traffic, migrates, locks match authority or reads user rows.
const identitySql=`SELECT current_database() AS database,
 current_user::text AS role, session_user::text AS session,
 NOT pg_is_in_recovery() AND current_setting('default_transaction_read_only')='off'
  AND current_setting('fsync')='on' AND current_setting('synchronous_commit')='on' AS durable,
 NOT (r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
  AND r.rolcanlogin AND NOT EXISTS (
   SELECT 1 FROM pg_catalog.pg_roles other
   WHERE other.oid<>r.oid AND pg_has_role(r.oid,other.oid,'MEMBER')
  )
  AND has_schema_privilege(r.oid, to_regnamespace('snake_lab'), 'CREATE') IS FALSE AS restricted
 FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`;
const prerequisitesSql=`SELECT
 has_schema_privilege(to_regnamespace('snake_lab'),'USAGE')
 AND NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['players','login_session','owned_cosmetic',
   'account_profile','account_event','match_lifecycle_v1','match_lifecycle_member_v1','match_outcome',
   'match_receipts','match_ledger','simulation_authority_v1','account_economy_config_v1']) t(name)
  LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass('snake_lab.'||name)
  WHERE c.relkind IS DISTINCT FROM 'r' OR c.relpersistence IS DISTINCT FROM 'p'
 ) AND EXISTS (
  SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid=to_regclass('snake_lab.match_history')
  AND c.relkind='v'
 ) AND EXISTS (
  SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid=to_regclass('snake_lab.account_ids')
  AND c.relkind='S' AND c.relpersistence='p' AND has_sequence_privilege(c.oid,'USAGE')
 ) AND NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['claim_match_authority_v1(uuid)','finalize_timed_match_v1(uuid,text,text)',
   'begin_timed_match_v1(uuid,text,text)','abort_timed_start_v1(uuid,text)',
   'recent_timed_matches_v1(bigint,boolean)','record_match(text,text)',
   'settle_next()','account_economy_selected_v1()']) f(signature)
  WHERE has_function_privilege(to_regprocedure('snake_lab.'||signature),'EXECUTE') IS DISTINCT FROM true
 ) AND NOT EXISTS (
  SELECT 1 FROM (VALUES
   ('players','SELECT INSERT'),('login_session','SELECT INSERT DELETE'),
   ('account_profile','SELECT INSERT'),('owned_cosmetic','SELECT INSERT'),('account_event','SELECT INSERT'),
   ('match_history','SELECT'),('match_receipts','SELECT')
  ) t(name, grants)
  CROSS JOIN LATERAL unnest(string_to_array(grants,' ')) p(privilege)
  WHERE has_table_privilege(to_regclass('snake_lab.'||name),privilege) IS DISTINCT FROM true
 ) AND NOT EXISTS (
  SELECT 1 FROM (VALUES
   ('players','balance'),('account_profile','equipped'),('account_profile','password_kdf'),
   ('account_profile','auth_epoch')
  ) t(name,column_name)
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=to_regclass('snake_lab.'||name)
     AND a.attname=column_name AND NOT a.attisdropped
  WHERE has_column_privilege(a.attrelid,a.attnum,'UPDATE') IS DISTINCT FROM true
 ) AS installed,
 NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['match_receipts','match_ledger','match_outcome','simulation_authority_v1',
   'match_lifecycle_v1','match_lifecycle_member_v1','account_economy_config_v1']) t(name)
  WHERE has_table_privilege(to_regclass('snake_lab.'||name),'INSERT, UPDATE, DELETE, TRUNCATE')
  OR has_any_column_privilege(to_regclass('snake_lab.'||name),'INSERT, UPDATE')
 ) AND has_table_privilege(to_regclass('snake_lab.account_economy_config_v1'),'SELECT') IS FALSE
   AS fenced`;

export async function assertHostedPostgresTarget(client,{database,accountEconomyProfile}={}){
 if(typeof database!=='string'||!(/^[a-z][a-z0-9_]{0,62}$/).test(database)||
  typeof accountEconomyProfile!=='string')throw Error('postgres_target_config_required');
 const {name}=resolveAccountEconomyProfile(accountEconomyProfile);
 await client.query('BEGIN READ ONLY');
 try{
  // Resolve functions in the server catalog, not in requester namespaces.
  await client.query('SET LOCAL search_path=pg_catalog');
  const {rows:[identity]}=await client.query(identitySql);
  if(identity?.database!==database||identity.role!=='snake_runtime'||identity.session!=='snake_runtime'||
   identity.durable!==true||identity.restricted!==true)throw Error('postgres_target_identity_or_privileges');
  const {rows:[checks]}=await client.query(prerequisitesSql);
  if(checks?.installed!==true||checks.fenced!==true)throw Error('postgres_target_schema_or_grants');
  await assertPostgresStarterProfile(client,name);
 }finally{
  await client.query('ROLLBACK');
 }
 // Do not return/store the target name, connection info, or role credentials.
 return {storage:'postgres',accountEconomyProfile:name};
}
