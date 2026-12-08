import {openSync,closeSync,constants,lstatSync,fstatSync,readSync,realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// This tool classifies declared evidence, not the contents of a trace or a
// provider's permissions. It never approves, deploys or contacts a host.
const VERSION='snake-release-evidence-v1';
const MAX_BYTES=16*1024,MAX_ARTIFACT_BYTES=1024*1024;
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const gates=Object.freeze({
 'frozen-candidate':'local-candidate',
 'local-acceptance':'local-candidate',
 'iphone-safari':'actual-device',
 'android-chrome':'actual-device',
 'macos-safari':'actual-device',
 'desktop-matrix':'actual-device',
 'network-n1':'kernel-network',
 'network-n2':'kernel-network',
 'reference-steady':'reserved-reference',
 'reference-soak':'reserved-reference',
 'target-restore':'authorized-target-rehearsal',
 'target-readiness':'authorized-target-rehearsal'
});
const scopes=new Set([...Object.values(gates),'emulated','unreserved-smoke','application-delay','eligible-simulation']);
const statuses=new Set(['pass','fail','partial','missing']);
const invalid=code=>new Error(code);
function exact(x,keys){
 return !!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype&&
  Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
}
export function emptyEvidence(build){
 if(!hash(build))throw invalid('invalid_candidate_hash');
 return {schema:VERSION,candidate:build,witnesses:[]};
}
export function reviewEvidence(report,expectedBuild){
 if(!hash(expectedBuild)||!exact(report,['schema','candidate','witnesses'])||report.schema!==VERSION||
    report.candidate!==expectedBuild||!Array.isArray(report.witnesses)||report.witnesses.length>Object.keys(gates).length)
   throw invalid('invalid_or_different_candidate');
 const rows=new Map();
 for(const entry of report.witnesses){
  if(!exact(entry,['gate','build','scope','status','proof'])||typeof entry.gate!=='string'||
     !Object.hasOwn(gates,entry.gate)||rows.has(entry.gate)||!hash(entry.build)||
     !scopes.has(entry.scope)||!statuses.has(entry.status)||
     (entry.status==='pass'?!hash(entry.proof):entry.proof!==null&&!hash(entry.proof)))
   throw invalid('invalid_or_duplicate_witness');
  rows.set(entry.gate,entry);
 }
 const annotated=Object.entries(gates).map(([gate,requiredScope])=>{
  const row=rows.get(gate);
  const review=!row||row.status==='missing'?'missing':
     row.build!==expectedBuild?'stale-candidate':
     row.status!=='pass'?row.status:
     row.scope!==requiredScope?'scope-insufficient':'declared-pass';
  return {gate,requiredScope,review};
 });
 return {schema:VERSION,candidate:expectedBuild,
  outcome:annotated.every(row=>row.review==='declared-pass')?'human-review-required':'hold',
  proofContentsVerified:false,deploymentAuthorized:false,gates:annotated};
}

const sameFile=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&
 a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
function readBoundedBytes(path,limit,{singleLink=false}={}){
 const expected=lstatSync(path,{bigint:true});
 if(!expected.isFile()||expected.size<1n||expected.size>BigInt(limit)||(singleLink&&expected.nlink!==1n))
  throw invalid('invalid_evidence_file');
 const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const stat=fstatSync(fd,{bigint:true}),size=Number(stat.size);
  if(!stat.isFile()||!sameFile(stat,expected)||(singleLink&&stat.nlink!==1n))
   throw invalid('invalid_evidence_file');
  const bytes=Buffer.alloc(size+1);let n=0;
  while(n<bytes.length){const got=readSync(fd,bytes,n,bytes.length-n,null);if(got===0)break;n+=got;}
  const after=fstatSync(fd,{bigint:true}),named=lstatSync(path,{bigint:true});
  if(n!==size||!sameFile(stat,after)||!sameFile(stat,named)||(singleLink&&(after.nlink!==1n||named.nlink!==1n)))
   throw invalid('invalid_evidence_file');
  return bytes.subarray(0,n);
 }finally{closeSync(fd);}
}
function readBounded(path){
 const bytes=readBoundedBytes(path,MAX_BYTES);
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
 catch{throw invalid('invalid_evidence_json');}
}
function proofDirectory(path){
 const dir=resolve(path);
 try{
  const stat=lstatSync(dir,{bigint:true});
  if(!stat.isDirectory()||realpathSync(dir)!==dir)throw invalid('invalid_proof_directory');
  return {dir,dev:stat.dev,ino:stat.ino};
 }catch{throw invalid('invalid_proof_directory');}
}
function requireSameDirectory(origin){
 const current=proofDirectory(origin.dir);
 if(current.dev!==origin.dev||current.ino!==origin.ino)throw invalid('invalid_proof_directory');
}
export function reviewEvidenceArtifacts(report,expectedBuild,path){
 const classified=reviewEvidence(report,expectedBuild);
 const origin=proofDirectory(path);
 const proofs=new Map(report.witnesses.map(row=>[row.gate,row.proof]));
 for(const row of classified.gates){
  if(row.review!=='declared-pass')continue;
  const proof=proofs.get(row.gate);
  requireSameDirectory(origin);
  try{
   const bytes=readBoundedBytes(join(origin.dir,proof+'.txt'),MAX_ARTIFACT_BYTES,{singleLink:true});
   row.artifact=createHash('sha256').update(bytes).digest('hex')===proof?'matched':'digest-mismatch';
  }catch(error){row.artifact=error.code==='ENOENT'?'missing':'invalid';}
  requireSameDirectory(origin);
  if(row.artifact!=='matched')row.review='proof-artifact-unverified';
 }
 const all=classified.gates.every(row=>row.artifact==='matched');
 return {...classified,outcome:all?'human-review-required':'hold',artifactDigestsVerified:all};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
  if(process.argv.length===4&&process.argv[2]==='--empty')console.log(JSON.stringify(emptyEvidence(process.argv[3]),null,2));
  else if(process.argv.length===5&&process.argv[2]==='--verify'||
          process.argv.length===6&&process.argv[2]==='--verify-proof-dir'){
   const report=readBounded(process.argv[4]),build=process.argv[3];
   const reviewed=process.argv[2]==='--verify-proof-dir'?
    reviewEvidenceArtifacts(report,build,process.argv[5]):reviewEvidence(report,build);
   console.log(JSON.stringify(reviewed,null,2));
   process.exitCode=reviewed.outcome==='hold'?1:0;
  }else throw invalid('usage_empty_or_verify_with_candidate_hash');
 }catch(error){
  const allowed=new Set(['invalid_candidate_hash','invalid_or_different_candidate','invalid_or_duplicate_witness',
   'invalid_evidence_file','invalid_evidence_json','invalid_proof_directory','usage_empty_or_verify_with_candidate_hash']);
  console.error(allowed.has(error.message)?error.message:'evidence_file_unavailable');
  process.exitCode=2;
 }
}
