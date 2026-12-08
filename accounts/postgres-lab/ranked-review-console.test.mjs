import test from 'node:test';
import assert from 'node:assert/strict';
import {engageRankedReviewConsole,parseRankedReviewConsole} from './ranked-review-console.mjs';

const env={
 SNAKE_REVIEW_PG_PORT:'6543',SNAKE_REVIEW_PG_DATABASE:'snake_ranked_ops_synthetic',
 SNAKE_REVIEW_PG_USER:'snake_review_synthetic',SNAKE_REVIEW_PG_PASSWORD:'fixture-only-value'
};
const caseId='123e4567-e89b-12d3-a456-426614174000';
test('operator console requires explicit action, a named local role, and no password on the command line',()=>{
 assert.ok(parseRankedReviewConsole(['--help'],{}).help.usage);
 assert.throws(()=>parseRankedReviewConsole(['resolve',caseId,'reviewed_no_change'],env),/ranked_review_usage/);
 assert.throws(()=>parseRankedReviewConsole(['resolve',caseId,'change_mmr','--confirm'],env),/ranked_review_usage/);
 assert.throws(()=>parseRankedReviewConsole(['list','51'],env),/ranked_review_usage/);
 for(const values of [{SNAKE_REVIEW_PG_DATABASE:'postgres'},{SNAKE_REVIEW_PG_PORT:'0'},
  {SNAKE_REVIEW_PG_HOST:'not-loopback.test'},{SNAKE_REVIEW_PG_USER:'snake_runtime'},
  {SNAKE_REVIEW_PG_USER:'snake_review_operator'},{SNAKE_REVIEW_PG_PASSWORD:''}]){
  assert.throws(()=>parseRankedReviewConsole(['list'],{...env,...values}),/ranked_review_local_config_required/);
 }
 const parsed=parseRankedReviewConsole(['resolve',caseId,'needs_escalation','--confirm'],env);
 assert.deepEqual(parsed.command,{kind:'resolve',caseId,decision:'needs_escalation'});
 assert.equal(parsed.connection.host,'127.0.0.1');
 assert.equal(parsed.connection.database,env.SNAKE_REVIEW_PG_DATABASE);
 assert.equal(JSON.stringify(parsed.command).includes(env.SNAKE_REVIEW_PG_PASSWORD),false);
});
test('operator console does not touch review data when the connected identity proof fails',async()=>{
 let statements=0,ended=false;
 await assert.rejects(engageRankedReviewConsole(['list'],env,async opts=>{
  assert.equal(opts.host,'127.0.0.1');
  return {
   async query(sql,args){
    statements++;assert.match(sql,/current_database/);
    assert.deepEqual(args,[env.SNAKE_REVIEW_PG_DATABASE,env.SNAKE_REVIEW_PG_USER]);
    return {rows:[{local:true,database:true,operator:false}]};
   },
   async end(){ended=true;}
  };
 }),/ranked_review_local_config_required/);
 assert.equal(statements,1);
 assert.equal(ended,true);
});

test('operator console sends only the explicit case and decision to the operator adapter',async()=>{
 const statements=[];
 const open=async()=>({
  async query(sql,args){
   statements.push({sql,args});
   if(statements.length===1)return {rows:[{local:true,database:true,operator:true}]};
   return {rows:[{value:{caseId,matchId:'rank_fixture_ops',reason:'result',status:'reviewed',
     createdAt:100,decision:'needs_escalation',resolvedAt:200}}]};
  },
  async end(){}
 });
 assert.deepEqual(await engageRankedReviewConsole(['resolve',caseId,'needs_escalation','--confirm'],env,open),{
   caseId,matchId:'rank_fixture_ops',reason:'result',status:'reviewed',createdAt:100,decision:'needs_escalation',resolvedAt:200
 });
 assert.match(statements[1].sql,/resolve_ranked_review_case_v1/);
 assert.deepEqual(statements[1].args,[caseId,'needs_escalation']);
});
