import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {digest} from './gate.mjs';
import {launchClosedPostgres,readClosedPostgresConfig} from './closed-postgres.mjs';

const env={SNAKE_ACCOUNT_STORAGE:'postgres',PORT:'32560',SNAKE_PUBLIC_ORIGIN:'https://snake.example.test',
 STAGING_CODE_SHA256:digest('synthetic gate value'),SNAKE_PG_HOST:'postgres.example.test',SNAKE_PG_PORT:'5432',
 SNAKE_PG_TLS_NAME:'postgres.example.test',SNAKE_PG_DATABASE:'snake_test',SNAKE_PG_PASSWORD:'fixture-secret',
 SNAKE_PG_CA_PEM:'-----BEGIN CERTIFICATE-----\ntest',SNAKE_ACCOUNT_PROFILE:'demo-v1'};

test('closed PostgreSQL launcher rejects implicit, ambiguous and non-HTTPS configuration',async()=>{
 for(const bad of [{},{...env,DATABASE_URL:'postgres://never-use-this'},{...env,SNAKE_ACCOUNT_STORAGE:'temporary-sqlite'}])
  assert.throws(()=>readClosedPostgresConfig(bad),/closed_postgres_configuration_invalid/);
 for(const origin of ['http://snake.example.test','https://snake.example.test/path','https://name@snake.example.test',
  'https://snake.example.test/','https://snake.example.test?x=y']){
  await assert.rejects(launchClosedPostgres(readClosedPostgresConfig({...env,SNAKE_PUBLIC_ORIGIN:origin}),{}),
   /closed_postgres_configuration_invalid/);
 }
 for(const port of ['0','+32000','032000','65536']){
  await assert.rejects(launchClosedPostgres(readClosedPostgresConfig({...env,PORT:port}),{}),
   /closed_postgres_configuration_invalid/);
 }
 const cfg=readClosedPostgresConfig(env);
 assert.equal(cfg.postgres.port,5432);assert.equal(cfg.port,32560);
 assert.equal(cfg.postgres.endpointHost,'postgres.example.test');
 assert.equal(cfg.postgres.accountEconomyProfile,'demo-v1');
 assert.equal(cfg.compactWire,false);
 assert.equal(readClosedPostgresConfig({...env,SNAKE_SNAPSHOT_WIRE:'deltas8-v3'}).compactWire,true);
 for(const wrong of ['','deltas8-v2','auto'])assert.throws(
  ()=>readClosedPostgresConfig({...env,SNAKE_SNAPSHOT_WIRE:wrong}),/closed_postgres_configuration_invalid/);
});

test('direct closed PostgreSQL CLI refuses ambiguous secrets before opening a listener',async()=>{
 const child=spawn(process.execPath,[fileURLToPath(new URL('./closed-postgres.mjs',import.meta.url))],{
  env:{...env,PATH:process.env.PATH,DATABASE_URL:'postgres://fixture-user:do-not-print-fixture@127.0.0.1/not_used'},
  stdio:['ignore','pipe','pipe'],signal:AbortSignal.timeout(6000),
 });
 let output='';
 for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{output+=data;});
 assert.deepEqual(await once(child,'close'),[1,null]);
 assert.equal(output,'closed_postgres_configuration_invalid\n');
});

test('closed PostgreSQL CLI rejects unknown arguments instead of falling through to start',async()=>{
 const file=fileURLToPath(new URL('./closed-postgres.mjs',import.meta.url));
 for(const args of [['--typo'],['--check-postgres','extra']]){
  const child=spawn(process.execPath,[file,...args],{env:{...env,PATH:process.env.PATH},
   stdio:['ignore','pipe','pipe'],signal:AbortSignal.timeout(6000)});
  let out='',err='';
  child.stdout.on('data',data=>{out+=data;});child.stderr.on('data',data=>{err+=data;});
  assert.deepEqual(await once(child,'close'),[2,null]);
  assert.equal(out,'');assert.equal(err,'closed_postgres_cli_usage\n');
 }
});
