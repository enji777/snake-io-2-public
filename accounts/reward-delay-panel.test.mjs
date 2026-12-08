import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const source=await readFile(new URL('./panel.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('function paintMatchStatus(rows)'),source.indexOf('// Keep section navigation'));
const text=entry=>({startedAt:1700,arena:'ice',score:4,rank:2,players:3,...entry});
function harness(){
 const nodes={
  'match-status-panel':{hidden:true},
  'match-status-rows':{children:[],replaceChildren(){this.children=[];},append(item){this.children.push(item);}}
 };
 const update=runInNewContext('let statusSignature="";'+code+'\npaintMatchStatus',{
  document:{createElement:()=>({textContent:''})},el:id=>nodes[id],matchDate:{format:()=>'Дата'}
 });
 const current=()=>nodes['match-status-rows'].children.map(item=>item.textContent);
 return {update,current,panel:nodes['match-status-panel']};
}
test('only an explicitly delayed durable pending final receives retry guidance',()=>{
 const h=harness();
 h.update([text({state:'final',payoutDelayed:true}),text({state:'final'}),text({state:'final',payoutDelayed:'true'}),
  text({state:'aborted',reason:'server_restart',payoutDelayed:true}),text({state:'started',payoutDelayed:true})]);
 const [delayed,pending,untrusted,abort]=h.current();
 assert.equal(h.current().length,4);
 assert.match(delayed,/Место 2 из 3 · Еда: 4 · Итог сохранён\. Начисление задерживается, сервер повторит попытку\./);
 assert.match(pending,/Итог сохранён\. Награда обрабатывается\./);
 assert.equal(untrusted,pending);
 assert.match(abort,/Матч прерван, награды нет/);
 assert.equal(h.panel.hidden,false);
 h.update([]);assert.equal(h.panel.hidden,true);assert.deepEqual(h.current(),[]);
});
