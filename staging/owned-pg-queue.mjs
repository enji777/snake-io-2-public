// Fixed aggregate only. The runtime role already reads receipts for history;
// neither payloads nor match identifiers are passed to the HTTP panel.
const summary = `WITH waiting AS MATERIALIZED (
 SELECT attempts FROM snake_lab.match_receipts WHERE settled_at IS NULL LIMIT 10001
), settled AS MATERIALIZED (
 SELECT 1 FROM snake_lab.match_receipts WHERE settled_at IS NOT NULL LIMIT 10001
)
SELECT (SELECT count(*)::int FROM waiting WHERE attempts<3) AS queued,
       (SELECT count(*)::int FROM waiting WHERE attempts>=3) AS "needsReview",
       (SELECT count(*)::int FROM settled) AS settled`;

const withoutExplicitBlocks=summary.replace(
 'WHERE settled_at IS NULL LIMIT','WHERE settled_at IS NULL AND ops_block_reason IS NULL LIMIT'
);

export function makeOwnedPostgresQueueReader(pool,{abortDiagnostics=false,blockDiagnostics=false}={}){
 let pending=null;
 return async function readQueue(){
  if(!pending){
   const work=async()=>{
    const db=await pool.connect();
    let began=false,tainted=false;
    const connectionLost=()=>{tainted=true;};
    db.on('error',connectionLost);
    try{
     await db.query(blockDiagnostics?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN READ ONLY');began=true;
     await db.query("SET LOCAL statement_timeout = '250ms'");
     const {rows}=await db.query(blockDiagnostics?withoutExplicitBlocks:summary);
     const blockRows=blockDiagnostics?(await db.query('SELECT * FROM snake_lab.ops_explicit_block_counts_v1()')).rows:null;
     const abortRows=abortDiagnostics?(await db.query('SELECT * FROM snake_lab.ops_aborted_recent_v1()')).rows:null;
     await db.query('COMMIT');began=false;
     const row=rows.length===1?rows[0]:null;
     const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000;
     if(!row||![row.queued,row.needsReview,row.settled].every(valid)||row.queued+row.needsReview>10000)return null;
     const queue={queued:row.queued,needsReview:row.needsReview,settled:row.settled};
     if(abortDiagnostics){
      const abort=abortRows.length===1?abortRows[0]:null;
      queue.aborts=abort?.complete===true&&valid(abort.serverRestart)&&valid(abort.rosterChanged)&&
       abort.serverRestart+abort.rosterChanged<=10000?{serverRestart:abort.serverRestart,rosterChanged:abort.rosterChanged}:null;
     }
     if(blockDiagnostics){
      const block=blockRows?.length===1?blockRows[0]:null;
      queue.blocks=block?.complete===true&&valid(block.invariantReview)&&valid(block.dependencyReview)&&
       block.invariantReview+block.dependencyReview<=10000?
       {invariantReview:block.invariantReview,dependencyReview:block.dependencyReview}:null;
     }
     return queue;
    } catch {
     if(began&&!tainted)try{await db.query('ROLLBACK');}catch{tainted=true;}
     else tainted=true;
     return null;
    } finally {
     try{db.release(tainted);}finally{db.off('error',connectionLost);}
    }
   };
   pending=work().catch(()=>null).finally(()=>{pending=null;});
  }
  // Response time is bounded even when the pool is congested. Reuse any
  // lingering checkout/query instead of starting another on each refresh.
  let timer;
  try{return await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(resolve,450,null);timer.unref();})]);}
  finally{clearTimeout(timer);}
 };
}
