import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('let spawnShieldHud=null'),source.indexOf('let edgeHud=null'));
const active={round:{phase:'active'}};
const protectedHead={alive:true,shield:true};
function harness(){
 const h={online:true,document:{hidden:false},awaiting:false,session:{mode:'timed'},badges:[]};
 h.gameInputPageActive=()=>!h.document.hidden&&!h.awaiting;
 h.createPowerHud=(id,role)=>{
  const el={id,role,hidden:true,textContent:''};
  h.badges.push(el);return el;
 };
 runInNewContext(code,h);
 return h;
}
test('starting protection comes only from the actual alive head and active round',()=>{
 const h=harness();
 for(const frame of [null,{}, {round:{phase:'waiting'}},{round:{phase:'countdown'}},
  {round:{phase:'finished'}}])h.paintSpawnProtection(frame,protectedHead);
 for(const own of [null,{alive:false,shield:true},{alive:true},{alive:true,shield:45},
  {alive:true,bodyShield:true,shield:false}])h.paintSpawnProtection(active,own);
 assert.deepEqual(h.badges,[]);
 h.paintSpawnProtection(active,protectedHead);
 const [one]=h.badges;
 assert.equal(one.id,'spawn-shield-hud');assert.equal(one.role,'status');
 assert.equal(one.hidden,false);assert.equal(one.textContent,'Стартовый щит: от змей, не от стен');
 h.paintSpawnProtection(active,{alive:true,shield:false,bodyShield:true});
 assert.equal(one.hidden,true);
 h.paintSpawnProtection(active,protectedHead);
 assert.equal(h.badges.length,1);assert.equal(one.hidden,false);
});
test('tab park, disconnect, death and round end clear the static shield status',()=>{
 const h=harness();
 const scenarios=[
  ()=>h.paintSpawnProtection(),
  ()=>{h.online=false;h.paintSpawnProtection(active,protectedHead);h.online=true;},
  ()=>{h.document.hidden=true;h.paintSpawnProtection(active,protectedHead);h.document.hidden=false;},
  ()=>h.paintSpawnProtection(active,{alive:false,shield:true}),
  ()=>h.paintSpawnProtection({round:{phase:'finished'}},protectedHead),
 ];
 for(const change of scenarios){
  h.paintSpawnProtection(active,protectedHead);assert.equal(h.badges[0].hidden,false);
  change();assert.equal(h.badges[0].hidden,true);
 }
});

test('free arena shows confirmed spawn and respawn protection, never during an unconfirmed connection',()=>{
 const h=harness(),frame={players:[protectedHead]};
 h.session.mode='sandbox';
 h.paintSpawnProtection(frame,protectedHead);
 assert.equal(h.badges.length,1);assert.equal(h.badges[0].hidden,false);
 h.paintSpawnProtection(frame,{alive:false,shield:true});assert.equal(h.badges[0].hidden,true);
 h.awaiting=true;
 h.paintSpawnProtection(frame,protectedHead);assert.equal(h.badges[0].hidden,true);
 h.awaiting=false;
 h.paintSpawnProtection(frame,protectedHead);assert.equal(h.badges[0].hidden,false);
 h.paintSpawnProtection();assert.equal(h.badges[0].hidden,true);
 assert.match(source,/noteBrowserOffline\(\);hideLiveGameCues\(\);parkSnapshotMusic\(\);resetFrameTiming\(\);paintTrainingPowers\(\)/);
});
