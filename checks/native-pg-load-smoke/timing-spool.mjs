import {createHash,randomUUID} from 'node:crypto';
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,openSync,readSync,
 realpathSync,unlinkSync,writeSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {traceFields} from './timing-pages.mjs';

const FILE='timing-v1.ndjson',CAP=64*1024*1024,MAX_ROWS=200_000,MAX_LINE=1024;
const label={kind:'snake-owned-timing',version:1,fields:traceFields};
const line=value=>JSON.stringify(value)+'\n';
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const shape=(o,keys)=>o&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));

function privateDirectory(raw){
 if(typeof raw!=='string'||!raw.startsWith('/')||resolve(raw)!==raw||realpathSync(raw)!==raw)
  throw Error('timing_artifact_use_canonical_absolute_directory');
 const stat=lstatSync(raw);
 if(!stat.isDirectory()||(stat.mode&0o077)!==0||stat.uid!==process.getuid())
  throw Error('timing_artifact_directory_must_be_private_and_owned');
 return raw;
}
function validate(row,count,lastAt){
 if(!Array.isArray(row)||row.length!==traceFields.length||!row.every(natural)||
  row[0]!==count+1||row[1]<=lastAt||row[3]+2<row[4]+row[5]+row[6]||count>=MAX_ROWS)
  throw Error('timing_artifact_row');
}

export function makeTimingSpool(directory,{rooms,seats}){
 const dir=privateDirectory(directory);
 if(!natural(rooms)||rooms<1||!natural(seats)||seats<rooms)throw Error('timing_artifact_topology');
 const stage=join(dir,'.timing-'+randomUUID()+'.partial'),final=join(dir,FILE);
 const hash=createHash('sha256');let fd=null,rows=0,pages=0,lastAt=-1,bytes=0,fullTopology=0,invalid=false,complete=false;
 function write(text,include=true){
  const buffer=Buffer.from(text);
  if(bytes+buffer.length>CAP)throw Error('timing_artifact_file_cap');
  for(let offset=0;offset<buffer.length;){
   const amount=writeSync(fd,buffer,offset,buffer.length-offset,null);
   if(amount<=0)throw Error('timing_artifact_write');
   offset+=amount;
  }
  bytes+=buffer.length;
  if(include)hash.update(buffer);
 }
 function abort(){
  if(fd!==null){closeSync(fd);fd=null;}
  if(!complete)try{unlinkSync(stage);}catch(error){if(error.code!=='ENOENT')throw error;}
 }
 try{
  fd=openSync(stage,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  write(line(label));
 }catch(error){abort();throw error;}
 return Object.freeze({
  append(batch){
   if(invalid||fd===null||!Array.isArray(batch)||batch.length<1||batch.length>256)throw Error('timing_artifact_page');
   try{
    const chunk=[];
    for(const row of batch){
     validate(row,rows,lastAt);
     if(row[7]===rooms&&row[8]===seats){
      if(row[4]<=0||row[5]<=0||row[6]<=0)throw Error('timing_artifact_missing_timing_partition');
      fullTopology++;
     }
     chunk.push(line(row));rows++;lastAt=row[1];
    }
    write(chunk.join(''));pages++;
   }catch(error){invalid=true;throw error;}
  },
  summary(){return {rows,pages,fullTopology};},
  publish(witness){
   if(invalid||fd===null||!witness||witness.dropped!==0||
    rows<1||witness.lastProduced!==rows||witness.pages!==pages)throw Error('timing_artifact_incomplete');
   try{
    const shape={kind:'end',rows,pages};
    const sha256=hash.update(line(shape)).digest('hex');
    write(line({...shape,sha256}),false);
    fsyncSync(fd);closeSync(fd);fd=null;
    // Atomic no-overwrite publication; the partial remains private on failure.
    linkSync(stage,final);unlinkSync(stage);complete=true;
    const directoryFd=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try{fsyncSync(directoryFd);}finally{closeSync(directoryFd);}
    return {file:FILE,rows,pages,fullTopology,bytes,contentSha256:sha256};
   }catch(error){invalid=true;throw error;}
  },
  abort
 });
}

export async function verifyTimingSpool(directory){
 const dir=privateDirectory(directory),hash=createHash('sha256');
 const fd=openSync(join(dir,FILE),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const stat=fstatSync(fd);
  if(!stat.isFile()||stat.size<1||stat.size>CAP||(stat.mode&0o077)!==0||stat.uid!==process.getuid())
   throw Error('timing_artifact_not_private');
  const block=Buffer.allocUnsafe(16384);
  // This readback runs after all measurement windows, never in the app.
  let buffer='',header=false,rows=0,lastAt=-1,bytes=0,result=null;
  for(let n;(n=readSync(fd,block,0,block.length,null))>0;){
   bytes+=n;
   if(bytes>stat.size)throw Error('timing_artifact_size_changed');
   buffer+=block.toString('latin1',0,n);
   for(let end;(end=buffer.indexOf('\n'))>=0;){
    const raw=buffer.slice(0,end);buffer=buffer.slice(end+1);
    if(raw.length>MAX_LINE||result)throw Error('timing_artifact_extra_or_oversize_line');
    const value=JSON.parse(raw);
    if(!header){
     if(raw!==JSON.stringify(label))throw Error('timing_artifact_header');
     header=true;hash.update(raw+'\n');continue;
    }
    if(shape(value,['kind','rows','pages','sha256'])&&value.kind==='end'){
     const shape={kind:'end',rows,pages:value.pages};
     const observed=hash.update(line(shape)).digest('hex');
     if(!rows||value.rows!==rows||!natural(value.pages)||value.pages===0||value.pages>rows||
      observed!==value.sha256||raw!==JSON.stringify({...shape,sha256:observed}))
      throw Error('timing_artifact_terminal');
     result={file:FILE,rows,pages:value.pages,contentSha256:observed};continue;
    }
    validate(value,rows,lastAt);
    if(raw!==JSON.stringify(value))throw Error('timing_artifact_noncanonical_row');
    rows++;lastAt=value[1];hash.update(raw+'\n');
   }
   if(buffer.length>MAX_LINE)throw Error('timing_artifact_extra_or_oversize_line');
  }
  if(!result||buffer||bytes!==stat.size||bytes!==fstatSync(fd).size)throw Error('timing_artifact_incomplete');
  return {...result,bytes};
 }finally{closeSync(fd);}
}
