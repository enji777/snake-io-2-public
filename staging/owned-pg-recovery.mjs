import {makePostgresRecoveryRepository} from '../accounts/postgres-lab/recovery-postgres.mjs';

const login='snake_recovery_fixture', actor='snake_recovery_runtime', owner='snakeqa';
const passwordOK=value=>typeof value==='string'&&/^[a-f0-9]{48}$/.test(value);
const uuidOK=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)&&value!=='00000000-0000-0000-0000-000000000000';
const invalid=()=>Error('owned_stage_pg_recovery_fixture_required');
const ignore=()=>{};

export async function openOwnedPgRecovery({config,params,Pool,Client,verifyPeer}){
 const {password,ownerPassword,ownerIncarnation}=config??{};
 if(![password,ownerPassword,params.password].every(passwordOK)||
    new Set([password,ownerPassword,params.password]).size!==3||!uuidOK(ownerIncarnation))throw invalid();
 const dba=new Client({...params,user:owner,password:ownerPassword});
 dba.on('error',ignore);
 try{
  await dba.connect();
  await verifyPeer(dba,{role:owner,session:owner,owner:true});
  const {rows:[row]}=await dba.query(`SELECT
   EXISTS(SELECT 1 FROM snake_lab.account_recovery_control_v1 WHERE singleton AND enabled AND incarnation=$1::uuid) AS enabled,
   (SELECT rolcanlogin AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
    FROM pg_catalog.pg_roles WHERE rolname='snake_recovery_fixture') AS restricted,
   (SELECT NOT (rolcanlogin OR rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
    FROM pg_catalog.pg_roles WHERE rolname='snake_recovery_runtime') AS actor_restricted,
   NOT pg_catalog.pg_has_role('snake_runtime','snake_recovery_runtime','MEMBER') AND
   NOT pg_catalog.pg_has_role('snake_runtime','snake_recovery_owner','MEMBER') AND
   NOT pg_catalog.pg_has_role('snake_recovery_fixture','snake_runtime','MEMBER') AND
   NOT pg_catalog.pg_has_role('snake_recovery_fixture','snake_recovery_owner','MEMBER') AND
   NOT pg_catalog.pg_has_role('snake_recovery_fixture','snakeqa','MEMBER') AND
   pg_catalog.pg_has_role('snake_recovery_fixture','snake_recovery_runtime','MEMBER') AND
   NOT pg_catalog.has_table_privilege('snake_recovery_fixture','snake_lab.account_profile','SELECT') AND
   NOT pg_catalog.has_table_privilege('snake_recovery_runtime','snake_lab.account_profile','SELECT') AS isolated`,[ownerIncarnation]);
  if(!row||Object.values(row).some(x=>x!==true))throw invalid();
 }catch{throw invalid();}
 finally{await dba.end();}
 const pool=new Pool({...params,user:login,password,max:2,verify(client,done){
  client.on('error',ignore);
  const finish=err=>{client.off('error',ignore);done(err);};
  void verifyPeer(client,{role:login,session:login}).then(async()=>{
   await client.query('SET ROLE snake_recovery_runtime');
   await verifyPeer(client,{role:actor,session:login,notLogin:true});
  }).then(()=>finish(),()=>finish(invalid()));
 }});
 let closing;
 const close=()=>closing??=pool.end();
 // Installed before the first checkout; never log failed credential, SQL or values.
 pool.on('error',ignore);
 try{
  await pool.query('SELECT 1 AS verified');
  const repository=makePostgresRecoveryRepository({ownerIncarnation,
   execute:(sql,values)=>{if(closing)throw invalid();return pool.query(sql,values);}});
  return {repository,close};
 }catch{await close();throw invalid();}
}
