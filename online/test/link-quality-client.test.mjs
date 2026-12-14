import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {makeLinkQuality,makeSnapshotLag} from '../public/recovery.js';

const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const selector='link-quality';
function rig({estimator=true,markup=true,debt=false}={}){
 let now=10,seq=0;
 const node={textContent:''},jobs=new Map();
 const doc={hidden:false,getElementById:id=>id===selector&&markup?node:null};
 const scope={recovery:{...(estimator?{makeLinkQuality}:{}),...(debt?{makeSnapshotLag}:{})},document:doc,online:true,quickPageParked:false,
  performance:{now:()=>now},setTimeout(fn,ms){jobs.set(++seq,{fn,at:now+ms});return seq;},
  clearTimeout(id){jobs.delete(id);}};
 scope.deviceControlsUnavailable=()=>Boolean(scope.feedUnconfirmed);
 const embed=source.slice(source.indexOf('const linkQuality='),source.indexOf('const frames='));
 const {syncLinkQuality,resetLinkQuality}=runInNewContext(embed+'\n({syncLinkQuality,resetLinkQuality})',scope);
 const session={room:'ABCDEF',id:'Seat',mode:'timed'};
 const snap=(phase='active',number=1,alive=true)=>
  ({round:{phase,number},players:[{id:session.id,alive}]});
 const snapshot=(at,obj,ack=null,restored=false)=>{
  now=at;syncLinkQuality(obj,session,ack,restored);
 };
 const ack=(sentAt,number=1)=>({ms:330,sentAt,scope:number});
 const advance=at=>{
  now=at;
  for(const [id,job] of [...jobs])if(job.at<=now){jobs.delete(id);job.fn();}
 };
 return {node,jobs,scope,doc,session,snap,ack,snapshot,resetLinkQuality,advance};
}

test('only an active foreground same-round own response can turn on the separate hint; idle expiry needs no frame',()=>{
 const x=rig(),f=x.snap();
 x.snapshot(100,f,x.ack(0),true);
 for(const t of [500,800])x.snapshot(t,f,x.ack(t-330));
 assert.equal(x.node.textContent,'');
 x.snapshot(1100,f,x.ack(770));
 assert.equal(x.node.textContent,'Отклик высокий');
 assert.equal(x.jobs.size,1);
 x.snapshot(1200,f,x.ack(870));
 assert.equal(x.jobs.size,1,'one expiry timer, not one per input');
 x.advance(6100);
 assert.equal(x.node.textContent,'Отклик высокий','timer takes recent real measurements into account');
 x.advance(6200);
 assert.equal(x.node.textContent,'');
 assert.equal(x.jobs.size,0);
});

test('hidden, terminal/dead, different round and new connection cannot keep or import samples',()=>{
 const x=rig(),f=x.snap();
 x.snapshot(0,f,null,true);
 const warm=(offset,number=1)=>{
  for(const t of [400,700,1000])x.snapshot(offset+t,x.snap('active',number),x.ack(offset+t-330,number));
  assert.equal(x.node.textContent,'Отклик высокий');
 };
 warm(0);x.snapshot(1100,x.snap('settling'));assert.equal(x.node.textContent,'');
 assert.equal(x.jobs.size,0);
 x.snapshot(1200,x.snap('active',2),x.ack(900,1));
 for(const t of [1400,1700,1910])x.snapshot(t,x.snap('active',2),x.ack(t-330,1));
 assert.equal(x.node.textContent,'');
 warm(2000,2);
 x.doc.hidden=true;x.snapshot(3100,x.snap('active',2),x.ack(2770,2));
 assert.equal(x.node.textContent,'');x.doc.hidden=false;
 x.snapshot(3200,x.snap('active',2),null,true);warm(3200,2);
 x.snapshot(4300,x.snap('active',2,false),x.ack(3970,2));
 assert.equal(x.node.textContent,'');assert.equal(x.jobs.size,0);
 x.scope.online=false;x.snapshot(4400,f,x.ack(4070));
 assert.equal(x.node.textContent,'');x.resetLinkQuality();
});

test('an older module or document simply stays quiet and needs no extra timers',()=>{
 for(const options of [{estimator:false},{markup:false}]){
  const x=rig(options);
  for(const t of [0,500,800,1100])x.snapshot(t,x.snap(),x.ack(Math.max(0,t-330)));
  assert.equal(x.node.textContent,'');assert.equal(x.jobs.size,0);
  x.resetLinkQuality();
 }
});

test('relative tick backlog warns in a playable epoch without input and hides on a fresh lifecycle',()=>{
 const x=rig({debt:true});
 const f=(tick,phase='active',number=1,alive=true)=>({...x.snap(phase,number,alive),tick});
 x.snapshot(100,f(0),null,true);
 x.snapshot(700,f(1));x.snapshot(1240,f(9));
 assert.equal(x.node.textContent,'Обновления игры запаздывают');
 assert.equal(x.jobs.size,0,'advisory adds no per-frame timers');
 x.snapshot(1260,f(9,'finished'));
 assert.equal(x.node.textContent,'');
 x.snapshot(1400,f(8,'active',2));
 x.snapshot(2000,f(9,'active',2));x.snapshot(2540,f(17,'active',2));
 assert.equal(x.node.textContent,'Обновления игры запаздывают');
 x.doc.hidden=true;x.snapshot(2600,f(18,'active',2));
 assert.equal(x.node.textContent,'');
 x.doc.hidden=false;x.snapshot(2620,f(18,'active',2),null,true);
 assert.equal(x.node.textContent,'');
});

test('ACK badge expiry does not remove independent backlog advice',()=>{
 const x=rig({debt:true}),f=tick=>({...x.snap(),tick});
 x.snapshot(100,f(0),null,true);
 for(const [at,tick] of [[500,10],[800,18],[1100,25]])x.snapshot(at,f(tick),x.ack(at-330));
 assert.equal(x.node.textContent,'Отклик высокий');
 x.snapshot(1800,f(28));x.snapshot(2360,f(36));
 assert.equal(x.node.textContent,'Обновления игры запаздывают');
 x.advance(6200);
 assert.equal(x.node.textContent,'Обновления игры запаздывают');
 x.scope.online=false;x.snapshot(6300,f(37));
 assert.equal(x.node.textContent,'');
});

test('buffered arrivals cannot display lag advice during an unconfirmed feed epoch',()=>{
 const x=rig({debt:true}),f=tick=>({...x.snap(),tick});
 x.snapshot(100,f(0),null,true);
 x.snapshot(700,f(1));x.snapshot(1240,f(9));
 assert.equal(x.node.textContent,'Обновления игры запаздывают');
 x.scope.feedUnconfirmed=true;
 for(const [at,tick] of [[1800,10],[2350,18],[2900,19],[3450,27]])
  x.snapshot(at,f(tick),x.ack(at-330));
 assert.equal(x.node.textContent,'');
 assert.equal(x.jobs.size,0);
 x.scope.feedUnconfirmed=false;
 x.snapshot(3500,f(28),x.ack(3100),true);
 assert.equal(x.node.textContent,'','first confirmed frame begins a new epoch');
 x.scope.quickPageParked=true;
 x.snapshot(4000,f(29));
 assert.equal(x.node.textContent,'');
});
