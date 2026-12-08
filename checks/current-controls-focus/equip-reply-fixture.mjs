import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {makeUnifiedServer} from '../../server.mjs';

const root=await mkdtemp(join(tmpdir(),'snake-equip-reply-')),dbPath=join(root,'equip.sqlite');
const app=makeUnifiedServer({dbPath});
const lines=createInterface({input:process.stdin});
let stopping;
function stop(){
 return stopping??=(async()=>{
  lines.close();process.stdin.pause();
  try{await app.stop();}finally{await rm(root,{recursive:true,force:true});}
 })().catch(()=>{process.exitCode=1;});
}
process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
app.listen(0,'127.0.0.1');await once(app,'listening');
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
lines.on('line',line=>{
 if(line!=='audit')return;
 const db=new DatabaseSync(dbPath,{readOnly:true});
 try {
  const values=(sql)=>db.prepare(sql).all().map(row=>Object.values(row)[0]);
  console.log(JSON.stringify({equipped:values('SELECT equipped FROM accounts ORDER BY id'),balances:values('SELECT balance FROM accounts ORDER BY id'),
   items:values('SELECT item FROM cosmetics ORDER BY account_id'),
   debits:values("SELECT delta FROM ledger WHERE action_key LIKE 'purchase:%' ORDER BY account_id")}));
 }finally{db.close();}
});
