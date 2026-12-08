import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {makeOwnedPostgresQueueReader} from './owned-pg-queue.mjs';

test('async queue coalesces reads and never treats loss or excess as zero',async()=>{
 const client=new EventEmitter();
 let connections=0,released=[],queries=[],mode='safe';
 client.release=tainted=>released.push(tainted);
 client.query=async sql=>{
  queries.push(sql);
  if(!sql.startsWith('WITH'))return {};
  if(mode==='drop'){client.emit('error',new Error('fixture disconnect'));throw Error('fixture disconnect');}
  const queued=mode==='safe'?2:10000;
  return {rows:[{queued,needsReview:1,settled:5,privateValue:'not passed through'}]};
 };
 const read=makeOwnedPostgresQueueReader({async connect(){connections++;return client;}});
 const actual=await Promise.all([read(),read(),read()]);
 assert.deepEqual(actual,Array.from({length:3},()=>({queued:2,needsReview:1,settled:5})));
 assert.equal(connections,1);
 assert.equal(queries[0],'BEGIN READ ONLY');assert.match(queries[1],/statement_timeout.*250ms/);
 assert.equal(queries.at(-1),'COMMIT');
 mode='overflow';assert.equal(await read(),null);
 mode='drop';assert.equal(await read(),null);
 assert.deepEqual(released,[false,false,true]);
 assert.equal(client.listenerCount('error'),0);
 assert.equal(queries.some(sql=>sql==='ROLLBACK'),false);
});

test('opt-in queue snapshot separates explicit blocks and declines oversized/incomplete reasons',async()=>{
 const client=new EventEmitter();
 let block={complete:true,invariantReview:1,dependencyReview:2,privateMatch:'exclude'},queries=[];
 client.release=tainted=>assert.equal(tainted,false);
 client.query=async sql=>{
  queries.push(sql);
  if(sql.startsWith('WITH'))return {rows:[{queued:8,needsReview:4,settled:7}]};
  if(sql.includes('ops_explicit_block_counts_v1'))return {rows:[block]};
  return {};
 };
 const pool={async connect(){return client;}};
 const read=makeOwnedPostgresQueueReader(pool,{blockDiagnostics:true});
 assert.deepEqual(await read(),{queued:8,needsReview:4,settled:7,blocks:{invariantReview:1,dependencyReview:2}});
 assert.match(queries[0],/REPEATABLE READ READ ONLY/);
 assert.match(queries[2],/IS NULL AND ops_block_reason IS NULL/);
 block={complete:false,invariantReview:1,dependencyReview:2};
 assert.deepEqual(await read(),{queued:8,needsReview:4,settled:7,blocks:null});
 block={complete:true,invariantReview:5000,dependencyReview:5001};
 assert.deepEqual(await read(),{queued:8,needsReview:4,settled:7,blocks:null});
 queries=[];
 assert.deepEqual(await makeOwnedPostgresQueueReader(pool)(),{queued:8,needsReview:4,settled:7});
 assert.ok(queries.every(sql=>!sql.includes('ops_block')&&!sql.includes('ops_explicit_block')));
});
