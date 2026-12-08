import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const js=await readFile(new URL('../public/client.js',import.meta.url),'utf8');
const a=js.indexOf('function makeLocalFrameReport('),b=js.indexOf('function showLocalFrameReport(',a);
const report=runInNewContext(js.slice(a,b)+'\nmakeLocalFrameReport');
test('the completed measurement report only serializes its numeric allowlist and mode',()=>{
 const sample={p95:17,fps:59,room:'XYZ666',nick:'PrivateNick'};
 const rect={width:371.5,height:287.2,id:'Sensitive'};
 const canvas={width:372,height:287,token:'SecretValue'};
 assert.equal(report(sample,rect,canvas,3,true),[
  'Змейка.io · замер в тренировке',
  'Размер арены на странице: 372×287 CSS px',
  'Буфер отрисовки: 372×287 px · DPR 3',
  'Фактический масштаб буфера: 1,00× по ширине, 1,00× по высоте. DPR сообщает браузер.',
  'Экономная графика: включена',
  'Оценка браузерных кадров/с: 59 · 95% интервалов ≤ 17 мс',
  'Окно: 3 с. Это не частота экрана и не пинг.'
 ].join('\n'));
 assert.equal(report({...sample,p95:NaN},rect,canvas,3,true),'');
 assert.equal(report(sample,rect,{width:0,height:287},3,true),'');
});

test('training report uses the correct Russian confirmation count',()=>{
 const label=runInNewContext(js.slice(js.indexOf('function trainingAckLabel('),js.indexOf('function syncFrameReportShortcut('))+
  '\ntrainingAckLabel');
 assert.deepEqual([0,1,2,5,11,14,21,24,128].map(label),[
  'подтверждений','подтверждение','подтверждения','подтверждений','подтверждений',
  'подтверждений','подтверждение','подтверждения','подтверждений'
 ]);
});

test('gap report counts only opted-in living training and serializes no identifiers',()=>{
 const seat={id:'PrivateSeat',training:true,quick:false};
 const snapshot={round:{phase:'active'},players:[{id:seat.id,alive:true,nick:'PrivateName'}]};
 const context={preferences:{frameDetail:true},session:seat,snapshot,lastFrameWindow:'Окно',
  lastFrameReport:'',framePauseCount:1,framePauseMax:800};
 const c=runInNewContext(js.slice(js.indexOf('let trainingFeedGapCount='),js.indexOf('const trainingWireCounts='))+
  js.slice(js.indexOf('function updateLocalFrameReport('),js.indexOf('function trainingAckLabel('))+
  '\n({recordTrainingFeedGap,updateLocalFrameReport})',context);
 c.updateLocalFrameReport();
 assert.doesNotMatch(context.lastFrameReport,/Паузы без принятого/);
 c.recordTrainingFeedGap();
 assert.match(context.lastFrameReport,/Паузы на переднем плане.*800 мс/);
 assert.match(context.lastFrameReport,/Паузы без принятого обновления \(от 600 мс\): 1\./);
 assert.doesNotMatch(context.lastFrameReport,/PrivateSeat|PrivateName/);
 context.preferences.frameDetail=false;c.recordTrainingFeedGap();
 context.preferences.frameDetail=true;seat.quick=true;c.recordTrainingFeedGap();
 seat.quick=false;seat.training=false;c.recordTrainingFeedGap();
 seat.training=true;snapshot.players[0].alive=false;c.recordTrainingFeedGap();
 snapshot.players[0].alive=true;snapshot.round.phase='finished';c.recordTrainingFeedGap();
 assert.match(context.lastFrameReport,/Паузы без принятого обновления \(от 600 мс\): 1\./);
});

test('a clamped buffer does not make different CSS size, density or effects comparable',()=>{
 const compare=runInNewContext(js.slice(js.indexOf('function sameFrameTimingContext('),a)+'\nsameFrameTimingContext');
 const b={width:1024,height:740};
 const c={width:710,height:370,bufferW:1024,bufferH:740,density:3,quiet:false,light:false,compactPortrait:false};
 const args=[710,370,b,3,false,false,false];
 assert.equal(compare(c,...args),true);
 for(const [index,value] of [[0,711],[1,371],[2,{...b,height:741}],[3,4],[4,true],[5,true],[6,true]]){
  const next=args.slice();next[index]=value;
  assert.equal(compare(c,...next),false);
 }
 const text=report({p95:17,fps:59},{width:710,height:370},b,3,false,true);
 assert.match(text,/Эффекты: уменьшены/);
});

test('the report uses the actual backing size on each axis and counts slow intervals out of the window',()=>{
 const detail={p50:16,p95:17,p99:65,max:95,over50:2,fps:59,intervals:175};
 const rect={width:400,height:370},buffer={width:800,height:500};
 const text=report(detail,rect,buffer,3,false,false);
 assert.match(text,/2,00× по ширине, 1,35× по высоте/);
 assert.match(text,/>50 мс: 2 из 175/);
 assert.doesNotMatch(report({...detail,intervals:1},rect,buffer,3,false,false),/из 1/);
});

test('the training scenario prints only known arena and mode labels, not account or room fields',()=>{
 const setup=runInNewContext(js.slice(js.indexOf('function trainingFrameSetting('),a)+'\ntrainingFrameSetting');
 const frame={arena:'ice',world:{width:1024,height:704},room:'SecretRoom'};
 const normal=setup(frame,{arena:'night',id:'SecretSeat'},false,false);
 assert.equal(normal,'Тренировка: Обычная тренировка · Лёд · поле 1024×704 ед.');
 assert.match(setup(frame,null,true,true),/Большая арена · задание с бонусами/);
 assert.equal(setup({...frame,arena:'UntrustedArena'},null,true,true),'');
 assert.equal(setup({...frame,world:{width:Infinity,height:704}},null,true,true),'');
 assert.match(report({p95:17,fps:59},{width:372,height:287},{width:744,height:574},3,false,false,normal),/Тренировка: Обычная тренировка/);
});


test('timing report cadence ranges are optional, internally consistent, and not screen Hz',()=>{
 const rect={width:400,height:370},buffer={width:800,height:500};
 const sample={p95:17,fps:59,intervals:175,between7And10:20,between15And19:140};
 const text=report(sample,rect,buffer,3,false,false);
 assert.match(text,/7–10 мс — 20 · 15–19 мс — 140 · остальные — 15 · всего 175/);
 assert.match(text,/Это не частота экрана/);
 for(const invalid of [{between7And10:-1},{between15And19:156},{between7And10:'20'},{intervals:0},{between7And10:undefined}])
  assert.doesNotMatch(report({...sample,...invalid},rect,buffer,3,false,false),/Интервалы браузера/);
});
