// Display only for the authenticated account's server-confirmed rated duel.
// No free text, no public listing, no automatic resend after an unknown write.
const endpoint='/ranked/review';
const rated=new Set(['win','loss','draw']);
const matchIdValid=id=>typeof id==='string'&&/^rank_[0-9a-f]{64}$/.test(id);
const reasons=new Map([
  ['connection','Проблема со связью'],['result','Спорный результат'],['conduct','Поведение соперника'],
]);
const dateFmt=new Intl.DateTimeFormat('ru',{dateStyle:'short',timeStyle:'short',timeZone:'UTC'});
const userId=id=>Number.isSafeInteger(id)&&id>0;
const timeOk=stamp=>Number.isSafeInteger(stamp)&&stamp>=0&&stamp<=8640000000000000;
const decisions=new Map([
  ['reviewed_no_change',{title:'Рассмотрено',detail:'Проверка завершена. Итог дуэли и рейтинг оставлены без изменений.'}],
  ['needs_escalation',{title:'Нужно дополнительное рассмотрение',detail:'Первичная проверка завершена. Эта отметка не меняет итог дуэли и рейтинг.'}],
]);
const copyFromServer=(view,accountId)=>{
  if(!view||view.accountId!==accountId||typeof view.canSubmit!=='boolean')throw Error('invalid_review_response');
  if(view.ticket===null)return {canSubmit:view.canSubmit,ticket:null};
  const {reason,status,createdAt,decision,resolvedAt}=view.ticket??{};
  if(view.canSubmit||!reasons.has(reason)||!timeOk(createdAt))throw Error('invalid_review_response');
  if(status==='open'&&decision==null&&resolvedAt==null)
    return {canSubmit:false,ticket:{reason,status,createdAt,decision:null,resolvedAt:null}};
  if(status==='reviewed'&&decisions.has(decision)&&timeOk(resolvedAt)&&resolvedAt>=createdAt)
    return {canSubmit:false,ticket:{reason,status,createdAt,decision,resolvedAt}};
  throw Error('invalid_review_response');
};
const movesForward=(prior,next)=>!prior||Boolean(next&&next.reason===prior.reason&&next.createdAt===prior.createdAt&&(
  prior.status==='open'||next.status==='reviewed'&&(
    next.resolvedAt>prior.resolvedAt||
    next.resolvedAt===prior.resolvedAt&&next.decision===prior.decision
  )
));

export function mountRankedReview(){
  const el=id=>document.getElementById(id);
  const panel=el('ranked-review');
  if(!panel)return Object.freeze({sync(){}});
  const title=el('ranked-review-title'),text=el('ranked-review-status'),form=el('ranked-review-form');
  const fieldset=el('ranked-review-reasons'),send=el('ranked-review-submit'),refresh=el('ranked-review-refresh');
  const ticketPanel=el('ranked-review-ticket'),ticketTitle=el('ranked-review-ticket-title');
  const ticketReason=el('ranked-review-ticket-reason'),ticketTime=el('ranked-review-ticket-date');
  const ticketDecision=el('ranked-review-ticket-decision'),updated=el('ranked-review-ticket-updated');
  const resolvedTime=el('ranked-review-ticket-resolved');
  let scope=null,view=null,flight=null,stale=true,rememberedTicket=null;
  const setText=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
  const visible=()=>!document.hidden&&!panel.hidden&&!panel.closest('[hidden]');
  const selected=()=>form.querySelector('input[name=reason]:checked')?.value;
  const canWrite=()=>visible()&&scope!==null&&view?.canSubmit===true&&!rememberedTicket&&!view.ticket&&!flight&&!stale;
  const tell=value=>setText(text,value);

  function draw(){
    const focused=document.activeElement, existed=form.contains(focused);
    form.hidden=!view?.canSubmit||Boolean(view?.ticket)||rememberedTicket!==null;
    ticketPanel.hidden=!view?.ticket;
    const verified=view?.ticket,decision=decisions.get(verified?.decision);
    ticketDecision.hidden=updated.hidden=!decision;
    setText(ticketTitle,decision?.title??'На рассмотрении');
    setText(ticketDecision,decision?.detail??'');
    if(verified){
      const {reason,createdAt,resolvedAt}=verified;
      setText(ticketReason,'Причина: '+reasons.get(reason));
      ticketTime.dateTime=new Date(createdAt).toISOString();
      setText(ticketTime,dateFmt.format(createdAt)+' UTC');
      if(resolvedAt!==null){
        resolvedTime.dateTime=new Date(resolvedAt).toISOString();
        setText(resolvedTime,dateFmt.format(resolvedAt)+' UTC');
      }
    }else{
      setText(ticketReason,'');ticketTime.removeAttribute('datetime');setText(ticketTime,'');
    }
    if(!decision){
      resolvedTime.removeAttribute('datetime');setText(resolvedTime,'');
    }
    fieldset.disabled=Boolean(flight)||stale;
    send.setAttribute('aria-disabled',String(!canWrite()||!reasons.has(selected())));
    refresh.setAttribute('aria-disabled',String(Boolean(flight)));
    if(visible()&&existed&&form.hidden)(view?.ticket?ticketTitle:title).focus({preventScroll:true});
  }
  async function request(reason){
    const writing=reason!==undefined;
    if(!visible()||!scope||flight||writing&&(!canWrite()||!reasons.has(reason)))return;
    const currentScope=scope;
    const {accountId,matchId}=currentScope;
    const controller=new AbortController(),stamp={controller};
    flight=stamp;
    const stillCurrent=()=>scope===currentScope&&flight===stamp;
    const deadline=setTimeout(()=>controller.abort(),6000);
    let lookup=false;
    tell(writing?'Отправляю обращение…':'Проверяю статус обращения…');
    draw();
    try{
      const answer=await fetch(endpoint+(writing?'':'?'+new URLSearchParams({matchId})),{
        method:writing?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,
        ...(writing?{headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(accountId)},
          body:JSON.stringify({matchId,reason})}:{}),
      });
      if(!stillCurrent())return;
      if(writing&&answer.status===409){
        // A concurrent tab may already have registered one. Only read it.
        stale=true;lookup=true;
        tell('Не удалось подтвердить отправку. Проверяю запись на сервере…');
        return;
      }
      if(answer.status===401||answer.status===403||answer.status===404){
        view=null;stale=true;
        tell('Обращение недоступно для этого профиля.');
        draw();
        return;
      }
      if(!answer.ok)throw Error('review_unavailable');
      const response=await answer.json();
      if(!stillCurrent())return;
      if(response?.accountId!==accountId){
        view=null;stale=true;tell('Профиль сменился. Обращение для этой дуэли недоступно.');
        draw();
        return;
      }
      const next=copyFromServer(response,accountId);
      if(writing&&!next.ticket)throw Error('review_unconfirmed');
      if(!movesForward(rememberedTicket,next.ticket))throw Error('stale_review_response');
      const changed=rememberedTicket&&next.ticket&&(rememberedTicket.status!==next.ticket.status||
        rememberedTicket.decision!==next.ticket.decision);
      if(next.ticket)rememberedTicket=next.ticket;
      view=next;stale=false;
      tell(next.ticket?(writing?(next.ticket.reason===reason?'Обращение зарегистрировано.':
        'По этой дуэли уже есть обращение.'):(changed?'Статус обращения обновлён.':'')):(next.canSubmit?
        'Выбери одну причину обращения.':'Для этой дуэли отправка обращения недоступна.'));
      draw();
    }catch{
      if(!stillCurrent())return;
      stale=true;
      tell(writing?'Отправка не подтверждена. Сначала обнови статус обращения.':'Не удалось проверить обращение. Попробуй обновить статус.');
    }finally{
      clearTimeout(deadline);
      if(flight===stamp){
        flight=null;draw();
        if(lookup&&visible())void request();
      }
    }
  }

  function sync(result){
    const next=userId(result?.accountId)&&matchIdValid(result.matchId)&&rated.has(result.outcome)?
      {accountId:result.accountId,matchId:result.matchId,outcome:result.outcome}:null;
    if(scope?.accountId===next?.accountId&&scope?.matchId===next?.matchId&&scope?.outcome===next?.outcome)return;
    scope=next;flight?.controller.abort();flight=null;view=null;rememberedTicket=null;stale=true;
    form.reset();panel.hidden=!next;tell('');draw();
    if(visible())void request();
  }
  refresh.addEventListener('click',()=>void request());
  form.addEventListener('change',draw);
  form.addEventListener('submit',event=>{
    event.preventDefault();const choice=selected();
    if(canWrite()&&reasons.has(choice))void request(choice);
  });
  const loadWhenVisible=()=>{if(visible()&&scope&&!view&&!flight)void request();};
  document.addEventListener('visibilitychange',loadWhenVisible);
  // A verified result can arrive just before its parent arena is opened.
  // Read only once the player can actually see the card.
  const watcher=new MutationObserver(loadWhenVisible);
  for(let parent=panel.parentElement;parent;parent=parent.parentElement)
    watcher.observe(parent,{attributes:true,attributeFilter:['hidden']});
  draw();
  return Object.freeze({sync});
}
