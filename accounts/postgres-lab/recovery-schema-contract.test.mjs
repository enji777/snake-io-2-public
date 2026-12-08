import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const sql=read('./recovery-v1.sql').replace(/^--.*$/gm,'');
const normalized=sql.replace(/\s+/g,' ');
const declarations=[...sql.matchAll(/CREATE FUNCTION snake_lab\.(\w+)\(([\s\S]*?)\)\s*RETURNS[\s\S]*?AS \$f\$([\s\S]*?)\$f\$;/g)];
const bodies=new Map(declarations.map(([,name,,body])=>[name,body.replace(/\s+/g,' ')]));
function ordered(body,markers){
 let offset=0;
 for(const marker of markers){
  const next=body.indexOf(marker,offset);assert.ok(next>=offset,marker);offset=next+marker.length;
 }
}

test('recovery SQL is an explicit transaction, default-off, and not wired into the existing PG adapter',()=>{
 assert.match(normalized,/^\s*BEGIN; /);
 assert.match(normalized,/COMMIT;\s*$/);
 assert.match(normalized,/enabled boolean NOT NULL DEFAULT false/);
 assert.match(normalized,/VALUES\(true,NULL,false\)/);
 assert.match(normalized,/CHECK\(NOT enabled OR incarnation IS NOT NULL\)/);
 assert.equal(declarations.length,6);
 assert.match(bodies.get('_recovery_allowed_v1'),/singleton AND enabled AND incarnation=p_incarnation FOR SHARE/);
 for(const [name,body] of bodies)if(name!=='_recovery_allowed_v1')
  assert.match(body,/IF NOT snake_lab\._recovery_allowed_v1\(p_incarnation\)/);
 assert.doesNotMatch(read('./postgres-accounts.mjs'),/recovery_(issue|consume)|recoveryEnabled/);
 assert.doesNotMatch(read('./runtime-grants.sql'),/snake_recovery_|account_recovery_/);
 assert.doesNotMatch(normalized,/\bTRUNCATE\b|\bDROP TABLE\b|\bUPDATE snake_lab\.account_recovery_control_v1\b/);
});

test('static least-privilege contract confines six functions to a non-login owner and five callable procs',()=>{
 assert.match(normalized,/NOT \(rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls\)/);
 assert.match(normalized,/ON r\.oid IN \(m\.member,m\.roleid\)/);
 assert.equal([...sql.matchAll(/SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp/g)].length,5);
 assert.equal([...sql.matchAll(/ALTER FUNCTION[^;]+OWNER TO snake_recovery_owner;/g)].length,6);
 assert.match(normalized,/REVOKE CREATE ON SCHEMA snake_lab FROM snake_recovery_owner/);
 assert.match(normalized,/REVOKE ALL ON TABLE snake_lab\.account_recovery_control_v1,[^;]+FROM PUBLIC,snake_runtime,snake_recovery_runtime/);
 assert.match(normalized,/REVOKE ALL ON FUNCTION snake_lab\._recovery_allowed_v1\(uuid\),[^;]+FROM PUBLIC,snake_runtime,snake_recovery_runtime/);
 const [grant]=normalized.match(/GRANT EXECUTE ON FUNCTION[^;]+TO snake_recovery_runtime/g)??[];
 assert.ok(grant);
 assert.equal([...grant.matchAll(/snake_lab\.recovery_\w+_v1\(/g)].length,5);
 assert.doesNotMatch(grant,/_recovery_allowed/);
 assert.deepEqual([...normalized.matchAll(/GRANT [^;]+TO snake_recovery_runtime/g)].map(x=>x[0]),[grant]);
});

test('static issuance contract checks batch and locks account then exact live session before replacement',()=>{
 assert.match(normalized,/digest bytea NOT NULL CHECK\(pg_catalog\.octet_length\(digest\)=32\)/);
 assert.match(normalized,/PRIMARY KEY\(account_id,generation,digest\)/);
 assert.match(normalized,/FOREIGN KEY\(account_id,generation\) REFERENCES snake_lab\.account_recovery_v1\(account_id,generation\)/);
 const issue=bodies.get('recovery_issue_v1');
 assert.match(issue,/cardinality\(p_digests\)=10/);
 assert.match(issue,/count\(DISTINCT d\.digest\).*<>10/);
 ordered(issue,[
  'FROM snake_lab.account_profile ap WHERE ap.id=p_account FOR UPDATE',
  'a.auth_epoch IS DISTINCT FROM p_expected_epoch',
  'a.salt IS DISTINCT FROM p_expected_salt',
  'a.verifier IS DISTINCT FROM p_expected_verifier',
  'WHERE s.account_id=p_account AND s.digest=p_session_digest FOR SHARE',
  'expiry<=floor(extract(epoch FROM clock_timestamp())',
  'coalesce(current_generation,0)<>p_expected_generation',
  'next_generation:=p_expected_generation+1',
  'DELETE FROM snake_lab.account_recovery_codes_v1',
  'INSERT INTO snake_lab.account_recovery_v1',
  'INSERT INTO snake_lab.account_recovery_codes_v1',
  'RETURN next_generation'
 ]);
});

test('static redemption contract locks, conditionally consumes, rolls back conflict, and revokes before success',()=>{
 const consume=bodies.get('recovery_consume_v1');
 ordered(consume,[
  'FROM snake_lab.account_profile ap WHERE ap.id=p_account FOR UPDATE',
  'a.name_key IS DISTINCT FROM p_name',
  'a.auth_epoch IS DISTINCT FROM p_expected_epoch',
  'current_generation IS DISTINCT FROM p_generation',
  'UPDATE snake_lab.account_recovery_codes_v1 c SET used_at=clock_timestamp()',
  'AND c.used_at IS NULL',
  'IF NOT FOUND THEN RETURN false',
  'UPDATE snake_lab.account_profile ap SET salt=p_salt,verifier=p_verifier,password_kdf=p_kdf,auth_epoch=ap.auth_epoch+1',
  "IF NOT FOUND THEN RAISE EXCEPTION 'recovery_write_conflict'",
  'DELETE FROM snake_lab.login_session s WHERE s.account_id=p_account',
  'RETURN true'
 ]);
 assert.doesNotMatch(consume,/INSERT INTO snake_lab\.login_session|COMMIT/);
});
