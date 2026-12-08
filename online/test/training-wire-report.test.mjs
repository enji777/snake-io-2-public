import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const js=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const range=js.slice(js.indexOf('const trainingWireCounts='),js.indexOf('function captureFrameReportIdentity('));
function fixture(){
 const session={id:'synthetic-seat-not-disclosed',training:true};
 const frame={players:[{id:session.id,alive:true}],round:{phase:'active'}};
 const scope={session,preferences:{frameDetail:true},online:true,document:{hidden:false},
  quickPageParked:false,deviceControlsUnavailable:()=>scope.unsupported};
 const {recordTrainingWire,trainingWireSummary}=runInNewContext(range+'\n({recordTrainingWire,trainingWireSummary});',scope);
 return {scope,frame,recordTrainingWire,trainingWireSummary};
}
test('report counts only accepted visible active live practice, and prints only predefined labels',()=>{
 const {scope,frame,recordTrainingWire,trainingWireSummary}=fixture();
 assert.equal(trainingWireSummary(),'');
 recordTrainingWire(frame,scope.session);
 recordTrainingWire(frame,scope.session,'pairs16-v2');
 recordTrainingWire(frame,scope.session,'deltas8-v3');
 const before=trainingWireSummary();
 assert.equal(before,'Принятые обновления: обычные 1 · V2 1 · V3 1.');
 for(const [key,value] of [['quickPageParked',true],['online',false],['unsupported',true],['document',{hidden:true}],['preferences',{frameDetail:false}]]){
  const old=scope[key];scope[key]=value;
  recordTrainingWire(frame,scope.session,'deltas8-v3');
  scope[key]=old;
 }
 recordTrainingWire(frame,{...scope.session},'deltas8-v3');
 recordTrainingWire({...frame,round:{phase:'finished'}},scope.session,'deltas8-v3');
 recordTrainingWire({...frame,players:[{id:scope.session.id,alive:false}]},scope.session,'deltas8-v3');
 scope.session.training=false;recordTrainingWire(frame,scope.session,'deltas8-v3');
 scope.session.training=true;scope.session.quick=true;recordTrainingWire(frame,scope.session,'deltas8-v3');
 assert.equal(trainingWireSummary(),before);
 scope.session.quick=false;recordTrainingWire(frame,scope.session,'DO-NOT-OUTPUT');
 recordTrainingWire({...frame,wire:'DO-NOT-OUTPUT'},scope.session);
 assert.equal(trainingWireSummary(),'Принятые обновления: обычные 1 · V2 1 · V3 1 · формат не определён 2.');
});

test('wire counts saturate and cannot grow without bound',()=>{
 const {scope,frame,recordTrainingWire,trainingWireSummary}=fixture();
 for(let i=0;i<12000;i++)recordTrainingWire(frame,scope.session,'deltas8-v3');
 assert.match(trainingWireSummary(),/V3 9999\.$/);
});
