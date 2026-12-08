import {canonicalFinal} from '../match-final.mjs';

// Supports a pg Pool, or an already connected pg Client for integration tests.
// One SQL call is one transaction when not inside an explicit caller transaction.
export function makeMatchStore(db){
 async function value(sql,args=[]){
  const result=await db.query(sql,args);
  return result.rows[0].result;
 }
 return {
  record:match=>value('SELECT snake_lab.record_match($1,$2) AS result',
   [match.matchId,canonicalFinal(match)]),
  settle:matchId=>value('SELECT snake_lab.settle_match($1) AS result',[matchId]),
  next:()=>value('SELECT snake_lab.settle_next() AS result')
 };
}
