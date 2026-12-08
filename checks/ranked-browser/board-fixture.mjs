import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';

const dbPath=process.argv[2];
if(!dbPath)throw Error('Missing isolated test database');
const enabled=process.argv[3]==='enabled';
const seasonId='test-season';
const aliases=new Map();
const publicEntries=Array.from({length:12},(_,i)=>({
 displayName:'Сезонный '+String(i+1).padStart(2,'0'),rating:1240-i*10,
 played:10+i,updatedAt:1_791_000_000_000-i*1000,
}));
const rankedBoard={
 seasonId,
 async mine(accountId){return {alias:aliases.get(accountId)??null};},
 async setAlias(accountId,alias){
  if(alias===null)aliases.delete(accountId);
  else aliases.set(accountId,alias);
  return {alias};
 },
 async page(requestedSeason,{offset=0,limit=10}){
  if(requestedSeason!==seasonId)throw Error('Unexpected fixture season');
  const entries=[...publicEntries,...Array.from(aliases,([,alias])=>({
   displayName:alias,rating:1500,played:18,updatedAt:1_791_000_200_000,
  }))].sort((a,b)=>b.rating-a.rating);
  return {rows:entries.slice(offset,offset+limit).map((row,i)=>({place:offset+i+1,...row})),
   nextOffset:offset+limit<entries.length?offset+limit:null};
 }
};
const app=makeUnifiedServer({
 dbPath,...(enabled?{localRanked:true,rankedBoard,
   rankedReadProfile:({id})=>({accountId:id,rating:1500,revision:0,eligiblePriorMatches:10,allowed:true}),
   rankedStart:async()=>({state:'running'})}:{}),
});
let stopping;
function stop(){
 return stopping??=app.stop().catch(()=>{process.exitCode=1;});
}
process.once('SIGINT',()=>void stop());
process.once('SIGTERM',()=>void stop());
const ready=once(app,'listening');app.listen(0,'127.0.0.1');await ready;
console.log(JSON.stringify({origin:'http://127.0.0.1:'+app.address().port}));
