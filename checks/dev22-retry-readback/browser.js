import {samples} from './samples.js';
const labels=Object.freeze({
 queue_retry_accepted_now:'Повтор принят.',
 queue_retry_previously_accepted:'Ранее уже подтверждено: повтор принят.',
 queue_retry_rejected_settled:'Повтор отклонён: запись уже обработана.',
 queue_retry_rejected_not_blocked:'Повтор отклонён: запись не заблокирована.',
 queue_retry_outcome_unknown:'Решение по запросу не подтверждено.',
 queue_event_pending_due:'Запись в очереди; повтор уже доступен.',
 queue_event_pending_waiting:'Запись в очереди; время повтора ещё не наступило.',
 queue_event_currently_blocked:'Запись сейчас заблокирована; требуется разбор.',
 queue_event_currently_settled:'Запись обработана.',
 queue_event_current_state_unknown:'Текущее состояние записи неизвестно.',
});
const el=id=>document.getElementById(id);
const choice=el('case'), preview=el('preview'), result=el('result'), heading=el('heading'),
 dialog=el('confirm'), accept=el('accept'), cancel=el('cancel'), readback=el('readback'),
 confirmProgress=el('confirm-progress');
const tick=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let busy=false, state='idle', calls=0, reads=0;
const demo=()=>Object.hasOwn(samples,choice.value)?samples[choice.value]:null;
Object.defineProperty(window,'readbackFixtureCounts',{value:()=>({simulations:calls,readbacks:reads}),writable:false});
function draw(item,notice){
 const commandText=labels[item?.command?.messageKey], currentText=labels[item?.currentEvent?.messageKey];
 if(item?.schema!=='own-reward-retry-readback-v1'||!commandText||!currentText){
  el('command').textContent=labels.queue_retry_outcome_unknown;
  el('event').textContent=labels.queue_event_current_state_unknown;
 }else{
  el('command').textContent=commandText;
  el('event').textContent=currentText;
 }
 result.hidden=false;el('progress').textContent=notice;
}
function fresh(){
 state='idle';result.hidden=true;preview.disabled=false;readback.hidden=true;readback.disabled=false;
 el('command').textContent=el('event').textContent=el('progress').textContent='';
}
choice.addEventListener('change',()=>{if(!busy&&!dialog.open)fresh();});
preview.addEventListener('click',()=>{
 if(!demo()||state!=='idle'||dialog.open||busy)return;
 confirmProgress.textContent='';accept.disabled=cancel.disabled=false;
 dialog.showModal();
});
cancel.addEventListener('click',()=>{if(!busy)dialog.close();});
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
dialog.addEventListener('close',()=>{if(state==='idle'&&!dialog.open)preview.focus();});
el('choice').addEventListener('submit',async e=>{
 e.preventDefault();
 const sample=demo();
 if(!sample||busy||state!=='idle'||!dialog.open)return;
 busy=true;state='submitting';calls++;
 accept.disabled=cancel.disabled=true;preview.disabled=true;choice.disabled=true;
 confirmProgress.textContent='Выполняю локальную имитацию…';confirmProgress.focus();
 await tick(350);
 draw(sample.initial,sample.loss?'В этом сценарии ответ потерян. Не отправляй запрос повторно.':'');
 readback.hidden=!sample.readback;
 state=sample.readback?'awaiting-read':'shown';
 choice.disabled=false;busy=false;
 dialog.close();
 heading.focus();
});
readback.addEventListener('click',async ()=>{
 const sample=demo();
 if(busy||state!=='awaiting-read'||!sample?.readback)return;
 busy=true;state='reading';reads++;choice.disabled=true;readback.disabled=true;
 el('progress').textContent='Читаю подтверждение…';heading.focus();
 await tick(100);
 draw(sample.readback,'Подтверждение прочитано. Новый запрос не отправлялся.');
 readback.hidden=true;choice.disabled=false;state='shown';busy=false;
});
