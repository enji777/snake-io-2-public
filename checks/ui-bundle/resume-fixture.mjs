import {once} from 'node:events';
import {makeUnifiedServer} from '../../server.mjs';
import {makeServer} from '../../online/server.mjs';
const running={
 unified:makeUnifiedServer({dbPath:':memory:',localPinnedUi:true,roundOptions:{seconds:12,countdown:.36}}),
 standalone:makeServer({localPinnedUi:true})
};
process.once('SIGTERM',()=>{void Promise.all(Object.values(running).map(server=>server.stop()));});
const origins=Object.fromEntries(await Promise.all(Object.entries(running).map(async([name,server])=>{
 server.listen(0,'127.0.0.1');await once(server,'listening');
 return [name,'http://127.0.0.1:'+server.address().port];
})));
console.log(JSON.stringify(origins));
