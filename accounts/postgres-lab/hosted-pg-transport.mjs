import {isIP} from 'node:net';
import {checkServerIdentity} from 'node:tls';
import {resolveAccountEconomyProfile} from '../account-economy-profile.mjs';
import {assertHostedPostgresTarget} from './hosted-target-preflight.mjs';

const dnsName=value=>typeof value==='string'&&value.length<=253&&
 /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value);
const keys=new Set(['endpointHost','port','tlsServerName','database','password','caPem','accountEconomyProfile']);
const failure=()=>Error('postgres_transport_unverified');
const isVerified=client=>{
 const s=client?.connection?.stream;
 return s?.encrypted===true&&s.authorized===true&&['TLSv1.2','TLSv1.3'].includes(s.getProtocol?.());
};

// Locally rehearsed transport for a *pre-provisioned* PostgreSQL target.
// No env, DNS discovery, DSN options, policy migration or provider mutation.
// Use a direct, session-affine endpoint, never a transaction pooler. A
// browser/app supervisor still has to claim the existing authority lock.
const badTransportConfig=()=>Error('postgres_transport_configuration_invalid');
function prepareTransport(config,Client){
 const fail=badTransportConfig;
 if(!config||typeof config!=='object'||Object.keys(config).length!==keys.size||
   Object.keys(config).some(k=>!keys.has(k))||typeof Client!=='function')
  throw fail();
 const {endpointHost:host,port,tlsServerName:name,database,password,caPem,accountEconomyProfile}=config;
 if(typeof host!=='string'||!dnsName(name)||isIP(name)!==0||
   !(isIP(host)===4||dnsName(host)&&host===name)||
   !Number.isInteger(port)||port<1||port>65535||
   typeof database!=='string'||!/^[a-z][a-z0-9_]{0,62}$/.test(database)||
   typeof password!=='string'||password.length<1||password.length>1024||password.includes('\0')||
   typeof caPem!=='string'||caPem.length>128*1024||!/^-----BEGIN CERTIFICATE-----\r?\n/.test(caPem)||
   typeof accountEconomyProfile!=='string')throw fail();
 try{resolveAccountEconomyProfile(accountEconomyProfile);}catch{throw fail();}
 // CA and hostname verification are both mandatory. pg sets SNI to its
 // host for DNS endpoints; require it to match the pinned name. Explicit
 // SNI is needed when dialing a pinned IPv4 address instead.
 const params={
  host,port,database,password,user:'snake_runtime',sslnegotiation:'postgres',
  ssl:{ca:caPem,servername:name,minVersion:'TLSv1.2',rejectUnauthorized:true,
   checkServerIdentity:(_host,cert)=>checkServerIdentity(name,cert)},
  options:'-c search_path=pg_catalog,public',replication:'false',client_encoding:'UTF8',
  application_name:'snake-runtime',enableChannelBinding:true,
  connectionTimeoutMillis:2500,statement_timeout:2500,lock_timeout:1500,
  idle_in_transaction_session_timeout:5000,query_timeout:3000
 };
 const verify=async client=>{
  if(!isVerified(client))throw failure();
  try{return await assertHostedPostgresTarget(client,{database,accountEconomyProfile});}
  catch{throw Error('postgres_target_preflight_failed');}
 };
 return {params,verify};
}
async function runTargetProbe(Client,{params,verify}){
 let probe;
 try{probe=new Client(params);}catch{throw failure();}
 // Do not leak driver error fields, which are outside our logging contract.
 probe.on('error',()=>{});
 try{
  try{await probe.connect();}catch{throw failure();}
  return await verify(probe);
 }finally{
  try{await probe.end();}catch{throw failure();}
 }
}

// Explicit operator preflight: one short-lived connection, no pool and no
// access to match authority, gameplay, HTTP, migrations or player rows.
export async function verifyPostgresTargetOnly(config,{Client}={}){
 return runTargetProbe(Client,prepareTransport(config,Client));
}

export async function openVerifiedPostgresRuntime(config,{Client,Pool}={}){
 if(typeof Pool!=='function')throw badTransportConfig();
 const prepared=prepareTransport(config,Client);
 const {params,verify}=prepared;
 await runTargetProbe(Client,prepared);
 // Probe uses its own connection. The match owner must receive a fresh
 // dedicated pool. Each new connection rechecks TLS and the SQL contract.
 try{
  return new Pool({...params,max:8,idleTimeoutMillis:10000,
   verify(client,done){
    // pg-pool removes its idle error listener before async verification.
    // Keep an error consumer until ownership is handed to the caller.
    let disconnected=false;
    const markDisconnected=()=>{disconnected=true;};
    client.on('error',markDisconnected);
    const finish=error=>{
     client.off('error',markDisconnected);
     done(disconnected?failure():error);
    };
    void verify(client).then(()=>finish(),finish);
   }});
 }catch{throw failure();}
}
