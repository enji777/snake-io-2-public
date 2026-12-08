import {parentPort,workerData} from 'node:worker_threads';
import {createAccounts} from './accounts.mjs';

const db=createAccounts({dbPath:workerData.dbPath});
const wait=new Int32Array(workerData.gate);
try{
 parentPort.postMessage({ready:true});
 if(Atomics.wait(wait,0,0,10000)==='timed-out')throw Error('fixture_barrier_timeout');
 parentPort.postMessage(db.settleMatch(workerData.final));
}finally{db.close();}
