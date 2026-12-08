const username=name=>typeof name==='string'&&/^[A-Za-z0-9_]{3,24}$/.test(name);
const tag=value=>typeof value==='string'&&/^[A-Z0-9]{2,6}$/.test(value);
const id=value=>Number.isSafeInteger(value)&&value>0;
const endpoint='/clan-cup/';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const round={1:'Полуфинал 1',2:'Полуфинал 2',3:'Финал'};
function checkedConsent(raw,accountId){
  if(raw?.accountId!==accountId)throw Error('clan_cup_consent_scope');
  if(raw.consent===null)return null;
  const {game,challengeId,status,myConsent,canConsent}=raw.consent??{};
  if(!id(game)||game>3||!uuid(challengeId)||!['none','one','both'].includes(status)||
    typeof myConsent!=='boolean'||typeof canConsent!=='boolean'||myConsent&&canConsent||
    myConsent&&status==='none'||canConsent&&status==='both')throw Error('clan_cup_consent_invalid');
  return {game,challengeId,status,myConsent,canConsent};
}


function checkedView(raw){
  if(!id(raw?.accountId)||!['registration','bracket'].includes(raw.state)||raw.capacity!==4||
    !Number.isInteger(raw.registered)||raw.registered<0||raw.registered>4||
    (raw.state==='bracket')!==(raw.registered===4)||typeof raw.canRegister!=='boolean'||
    !Array.isArray(raw.teammates)||raw.teammates.length>20||!raw.teammates.every(username)||
    new Set(raw.teammates.map(x=>x.toLowerCase())).size!==raw.teammates.length||!Array.isArray(raw.bracket))return null;
  let entry=null;
  if(raw.myEntry!==null){
    const value=raw.myEntry;
    if(!value||!tag(value.tag)||!username(value.captain)||!username(value.teammate)||
      value.captain.toLowerCase()===value.teammate.toLowerCase()||raw.registered===0)return null;
    entry={tag:value.tag,captain:value.captain,teammate:value.teammate};
  }
  if(raw.canRegister&&(entry||raw.state==='bracket'))return null;
  let semifinalists=[];
  if(raw.state==='bracket'){
    const [first,second,final]=raw.bracket;
    if(raw.bracket.length!==3||first?.round!=='semifinal'||second?.round!=='semifinal'||final?.round!=='final'||
      first.slot!==1||second.slot!==2||final.slot!==1||
      ![first,second,final].every(row=>Array.isArray(row.teams)&&row.teams.length===2)||
      final.teams.some(team=>team!==null))return null;
    semifinalists=[...first.teams,...second.teams];
    if(!semifinalists.every(tag)||new Set(semifinalists).size!==4||entry&&!semifinalists.includes(entry.tag))return null;
  }else if(raw.bracket.length!==0)return null;
  return {accountId:raw.accountId,state:raw.state,registered:raw.registered,canRegister:raw.canRegister,
    teammates:[...raw.teammates],entry,semifinalists};
}

function checkedProgress(raw,accountId,seeded){
  if(raw?.accountId!==accountId||!Array.isArray(raw.rounds)||raw.rounds.length!==3||seeded.length!==4)
    throw Error('clan_cup_progress_invalid');
  const byGame={};
  for(const row of raw.rounds){
    const {game,teams,state,winnerTag,deadlineAt,expired}=row??{};
    if(!id(game)||game>3||byGame[game]||!Array.isArray(teams)||teams.length!==2||
      !teams.every(team=>team===null||tag(team))||!['awaiting','running','won','draw','aborted'].includes(state)||
      state==='won'&&(!tag(winnerTag)||!teams.includes(winnerTag))||state!=='won'&&winnerTag!==null||
      state!=='awaiting'&&teams.includes(null))throw Error('clan_cup_progress_invalid_round');
    if(game<3&&(teams[0]!==seeded[(game-1)*2]||teams[1]!==seeded[(game-1)*2+1]))
      throw Error('clan_cup_progress_invalid_seed');
    if((deadlineAt!==undefined||expired!==undefined)&&
      (!id(deadlineAt)||deadlineAt>8.64e15||typeof expired!=='boolean'||
       expired&&['running','won'].includes(state)))throw Error('clan_cup_progress_invalid_deadline');
    byGame[game]={teams:[...teams],state,winnerTag,deadlineAt,expired};
  }
  const final=byGame[3],eligible=[byGame[1].winnerTag,byGame[2].winnerTag];
  if(final.teams.some((team,i)=>team!==eligible[i]))throw Error('clan_cup_progress_invalid_final');
  return byGame;
}
const teamLabel=value=>value===null?'победитель пока неизвестен':'['+value+']';
function progressCopy(row,game){
  if(!row)return '';
  const consequence=game===3?'чемпион не определён':'финалист не определён';
  const deadline=row.deadlineAt===undefined?'':new Intl.DateTimeFormat('ru-RU',{
    timeZone:'UTC',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',
  }).format(row.deadlineAt)+' UTC';
  if(row.state==='running')return ' · матч идёт';
  if(row.state==='won')return ' · победитель '+teamLabel(row.winnerTag);
  if(row.state==='awaiting')return row.expired?' · срок истёк, '+consequence:deadline?' · до '+deadline:'';
  const result=row.state==='draw'?' · ничья, '+consequence:' · матч прерван, '+consequence;
  return result+(row.expired?' · срок истёк':deadline?' · до '+deadline:'');
}

function mountCup(panel){
  const consentEnabled=panel.hasAttribute('data-clan-cup-consent');
  const cupPlayEnabled=panel.hasAttribute('data-clan-cup-play');
  const replayEnabled=panel.hasAttribute('data-clan-cup-replay');
  const withdrawEnabled=panel.hasAttribute('data-clan-cup-withdraw');
  const draftEnabled=panel.hasAttribute('data-clan-cup-draft');
  // Static template only. Everything from the server uses text nodes.
  panel.innerHTML=`
    <h2 id="clan-cup-title" tabindex="-1">Клановый кубок</h2>
    <p class="mode-note">${cupPlayEnabled?'Локальная проверка кубка 2×2 на четыре клана. Здесь можно подать заявку и посмотреть сетку. Для матча нужны согласие капитанов и готовность всех игроков.':
      'Кубок 2×2 на четыре клана. Здесь можно подать заявку и посмотреть сетку. Матчи кубка пока не запускаются.'}</p>
    ${replayEnabled?'<p class="mode-note">После ничьей или прерывания разрешена одна переигровка. Закрой старый вызов и создай новый с тем же составом. Оба капитана и все четыре игрока подтверждают заново.</p>':''}
    <p id="clan-cup-status" class="mode-note" role="status" aria-live="polite" aria-atomic="true"></p>
    <p id="clan-cup-count" class="mode-note" hidden></p>
    <p id="clan-cup-registration" tabindex="-1" hidden></p>
    <div id="clan-cup-draft-controls" hidden>
      <button id="clan-cup-draft-load" type="button" class="secondary">Подготовить вызов из сетки</button>
      <p id="clan-cup-draft-status" role="status" aria-live="polite"></p>
      <button id="clan-cup-draft-send" type="button" hidden>Отправить вызов</button>
    </div>
    <form id="clan-cup-register" method="dialog" aria-labelledby="clan-cup-register-title" hidden>
      <h3 id="clan-cup-register-title">Подать заявку от клана</h3>
      <p class="mode-note">Капитан играет сам и выбирает одного соклановца. После отправки заявки состав здесь не меняется.</p>
      <label for="clan-cup-teammate">Напарник из клана</label>
      <select id="clan-cup-teammate" name="teammate" required>
        <option value="">Выбери напарника</option>
      </select>
      <div class="join-actions">
        <button id="clan-cup-submit" type="submit">Подать заявку</button>
      </div>
    </form>
    <section id="clan-cup-bracket" aria-labelledby="clan-cup-bracket-title" hidden>
      <h3 id="clan-cup-bracket-title" tabindex="-1">Сетка кубка</h3>
      <ol aria-label="Полуфиналы и финал">
        <li id="clan-cup-semi-1"></li>
        <li id="clan-cup-semi-2"></li>
        <li id="clan-cup-final">Финал: победители полуфиналов</li>
      </ol>
      <p id="clan-cup-champion" role="status" aria-live="polite" aria-atomic="true" hidden></p>
      <p id="clan-cup-progress-warning" class="mode-note" role="status" aria-live="polite" aria-atomic="true" hidden></p>
    </section>
    <section id="clan-cup-consent" aria-labelledby="clan-cup-consent-title" hidden>
      <h3 id="clan-cup-consent-title" tabindex="-1"></h3>
      <p class="mode-note">Этот вызов уже принят, а его составы совпадают с заявками в кубок. Согласие не запускает матч.</p>
      <p id="clan-cup-consent-status" class="mode-note" role="status" aria-live="polite" aria-atomic="true"></p>
      <p id="clan-cup-withdraw-note" class="mode-note" hidden>После отзыва для игры понадобится новый вызов. Уже начатый матч отозвать нельзя.</p>
      <div class="join-actions">
        <button id="clan-cup-consent-submit" type="button" aria-describedby="clan-cup-consent-status" hidden>Дать согласие на матч кубка</button>
        <button id="clan-cup-withdraw" type="button" class="secondary" aria-describedby="clan-cup-withdraw-note" hidden>Отозвать согласие</button>
      </div>
    </section>
    <div class="join-actions">
      <button id="clan-cup-refresh" class="secondary" type="button" aria-describedby="clan-cup-status">Обновить кубок</button>
    </div>`;
  panel.setAttribute('aria-labelledby','clan-cup-title');
  const get=id=>document.getElementById(id);
  const title=get('clan-cup-title'), status=get('clan-cup-status'), count=get('clan-cup-count');
  const registration=get('clan-cup-registration'), bracket=get('clan-cup-bracket');
  const semifinal1=get('clan-cup-semi-1'),semifinal2=get('clan-cup-semi-2'),final=get('clan-cup-final');
  const champion=get('clan-cup-champion'),progressWarning=get('clan-cup-progress-warning');
  const form=get('clan-cup-register'),teammate=get('clan-cup-teammate'),send=get('clan-cup-submit');
  const refresh=get('clan-cup-refresh'),lobby=get('lobby');
  const consentPanel=get('clan-cup-consent'),consentTitle=get('clan-cup-consent-title');
  const consentLive=get('clan-cup-consent-status'),consentSend=get('clan-cup-consent-submit');
  const withdraw=get('clan-cup-withdraw'),withdrawNote=get('clan-cup-withdraw-note');
  const draftControls=get('clan-cup-draft-controls'),draftLoad=get('clan-cup-draft-load');
  const draftStatus=get('clan-cup-draft-status'),draftSend=get('clan-cup-draft-send');
  let view=null,pending=null,needRead=false,stale=true,renderedOptions='',optionOwner=null;
  let consent=null,consentNotice='',consentRefreshOnly=false;
  let draft=null,draftNotice='';
  let progress=null,progressStale=false;
  const clearProgress=()=>{progress=null;progressStale=false;};
  const active=()=>!document.hidden&&!lobby?.hidden;
  const tell=text=>{if(status.textContent!==text)status.textContent=text;};
  const text=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
  const disable=(node,on)=>node.setAttribute('aria-disabled',String(Boolean(on)));
  const canSend=()=>active()&&!pending&&!stale&&view?.canRegister&&!view.entry&&view.teammates.includes(teammate.value);
  const canConsent=()=>consentEnabled&&active()&&view?.state==='bracket'&&consent?.canConsent&&
    !stale&&!pending&&!consentRefreshOnly;
  const canWithdraw=()=>withdrawEnabled&&active()&&view?.state==='bracket'&&consent?.myConsent&&
    !stale&&!pending&&!consentRefreshOnly;
  const clearConsent=()=>{consent=null;consentNotice='';consentRefreshOnly=false;};
  const consentCopy=value=>{
    if(value.status==='both')return cupPlayEnabled?
      'Оба капитана согласились. Каждый из четырёх игроков должен отдельно нажать «Я готов к матчу кубка» в разделе кланового матча 2×2.':
      'Оба капитана согласились. Матч пока не запущен.';
    if(value.myConsent)return 'Ты согласился. Ждём второго капитана.';
    if(value.status==='one')return value.canConsent?'Второй капитан уже согласился.':'Один капитан согласился. Ждём второго.';
    return value.canConsent?'Согласий пока нет.':'Ждём согласия обоих капитанов.';
  };
  const placeholder=document.createElement('option');
  placeholder.value='';placeholder.textContent='Выбери напарника';

  function paint(){
    const focused=document.activeElement,canEdit=Boolean(view?.canRegister&&view.teammates.length&&!view.entry);
    panel.hidden=!view;
    count.hidden=!view;text(count,view?'Заявок: '+view.registered+' из 4':'');
    form.hidden=!canEdit;
    const mark=JSON.stringify(canEdit?[view.accountId,...view.teammates]:[]);
    if(renderedOptions!==mark){
      const selected=teammate.value;
      const sameOwner=canEdit&&optionOwner===view.accountId;
      renderedOptions=mark;optionOwner=canEdit?view.accountId:null;
      const options=[placeholder];
      if(canEdit)for(const name of view.teammates){
        const option=document.createElement('option');option.value=name;option.textContent=name;options.push(option);
      }
      teammate.replaceChildren(...options);
      teammate.value=sameOwner&&view.teammates.includes(selected)?selected:'';
    }
    const entry=view?.entry;
    registration.hidden=!entry;
    text(registration,entry?'Заявка принята · ['+entry.tag+'] '+entry.captain+' и '+entry.teammate:'');
    bracket.hidden=view?.state!=='bracket';
    const list=view?.semifinalists??[];
    text(semifinal1,list.length?'Полуфинал 1: '+teamLabel(list[0])+' — '+teamLabel(list[1])+progressCopy(progress?.[1],1):'');
    text(semifinal2,list.length?'Полуфинал 2: '+teamLabel(list[2])+' — '+teamLabel(list[3])+progressCopy(progress?.[2],2):'');
    const last=progress?.[3];
    const contenders=last?.teams.some(Boolean)?last.teams.map(teamLabel).join(' — '):'победители полуфиналов';
    text(final,'Финал: '+contenders+progressCopy(last,3));
    champion.hidden=last?.state!=='won';
    text(champion,champion.hidden?'':'Чемпион кубка: '+teamLabel(last.winnerTag));
    progressWarning.hidden=!cupPlayEnabled||bracket.hidden||!progressStale;
    text(progressWarning,progressWarning.hidden?'':progress?
      'Не удалось обновить ход кубка. Показано последнее подтверждённое состояние.':
      'Не удалось проверить ход матчей. Показаны пары из исходной сетки.');
    disable(refresh,pending);
    disable(send,!canSend());
    const showConsent=Boolean(consentEnabled&&view?.state==='bracket'&&consent);
    consentPanel.hidden=!showConsent;
    consentSend.hidden=!showConsent||!consent?.canConsent;
    text(consentTitle,showConsent?round[consent.game]+' · согласие на матч':'');
    text(consentLive,showConsent?consentNotice||consentCopy(consent):'');
    disable(consentSend,!canConsent());
    withdraw.hidden=!showConsent||!withdrawEnabled||!consent?.myConsent;
    withdrawNote.hidden=withdraw.hidden;disable(withdraw,!canWithdraw());
    draftControls.hidden=!draftEnabled||view?.state!=='bracket'||!entry;
    draftSend.hidden=!draft;
    disable(draftLoad,pending||stale);disable(draftSend,pending||stale||!draft);
    text(draftStatus,draftNotice);
    if(form.hidden&&form.contains(focused)&&active())(entry?registration:title).focus({preventScroll:true});
    else if(active()&&(consentPanel.hidden&&consentPanel.contains(focused)||consentSend.hidden&&focused===consentSend||withdraw.hidden&&focused===withdraw)){
      (showConsent?consentTitle:view?.state==='bracket'?get('clan-cup-bracket-title'):title).focus({preventScroll:true});
    }
  }
  function show(next){
    if(next?.accountId!==view?.accountId||next?.state!=='bracket'||
      next.semifinalists.join('/')!==view?.semifinalists.join('/')){
      clearConsent();clearProgress();
    }
    view=next;stale=false;paint();
    tell(next?.state==='bracket'?'Четыре клана набраны. Сетка сформирована.':
      next?.state==='registration'?'Регистрация открыта.':'Войди в аккаунт, чтобы открыть кубок.');
  }
  function discard(reload=false){
    pending?.abort();pending=null;view=null;stale=true;clearConsent();clearProgress();draft=null;draftNotice='';
    needRead=reload;
    tell('');paint();
    if(reload&&active()){needRead=false;void load();}
  }
  async function loadConsent(controller,owner,current){
    if(!consentEnabled||view?.state!=='bracket'||view.accountId!==owner||!current())return;
    try{
      const answer=await fetch(endpoint+'consent',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
      if(!current())return;
      if(answer.status===401){discard();needRead=true;return;}
      if(!answer.ok)throw Error('clan_cup_consent_status');
      const raw=await answer.json();
      if(!current())return;
      if(raw&&Object.hasOwn(raw,'accountId')&&raw.accountId!==owner){discard();needRead=true;return;}
      consent=checkedConsent(raw,owner);consentNotice='';consentRefreshOnly=false;
    }catch{
      if(pending!==controller||!active()||view?.accountId!==owner)return;
      consentRefreshOnly=true;
      const copy='Не удалось обновить согласия. Нажми «Обновить кубок».';
      if(consent)consentNotice=copy;
      else tell(copy);
    }
    paint();
  }
  async function loadProgress(controller,owner,current){
    if(!cupPlayEnabled||view?.state!=='bracket'||view.accountId!==owner||!current())return;
    try{
      const answer=await fetch(endpoint+'progress',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
      if(!current())return;
      if(answer.status===401){discard();needRead=true;return;}
      if(!answer.ok)throw Error('clan_cup_progress_status');
      const raw=await answer.json();
      if(!current())return;
      if(raw&&Object.hasOwn(raw,'accountId')&&raw.accountId!==owner){discard();needRead=true;return;}
      progress=checkedProgress(raw,owner,view.semifinalists);progressStale=false;
    }catch{
      if(pending!==controller||!active()||view?.accountId!==owner)return;
      progressStale=true;
    }
    paint();
  }
  async function refreshBracket(controller,owner,current,quiet=false){
    await Promise.all([
      !quiet||!consentRefreshOnly?loadConsent(controller,owner,current):null,
      loadProgress(controller,owner,current),
    ]);
  }
  async function load(quiet=false){
    if(!active()||pending)return;
    const controller=new AbortController();
    const current=()=>pending===controller&&!controller.signal.aborted&&active();
    pending=controller;paint();
    if(!quiet)tell('Обновляю данные кубка…');
    const deadline=setTimeout(()=>controller.abort(),5000);
    try{
      const answer=await fetch(endpoint+'status',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
      if(!current())return;
      if(answer.status===401||answer.status===403){show(null);return;}
      if(!answer.ok)throw Error('clan_cup_status');
      const raw=await answer.json();
      if(!current())return;
      const next=checkedView(raw);
      if(!next)throw Error('clan_cup_invalid');
      show(next);
      await refreshBracket(controller,next.accountId,current,quiet);
    }catch{
      if(pending!==controller||!active())return;
      stale=true;progressStale=true;tell('Не удалось обновить кубок. Нажми «Обновить кубок».');
    }finally{
      clearTimeout(deadline);
      if(pending===controller){pending=null;paint();}
    }
  }
  async function register(){
    if(!canSend())return;
    const accountId=view.accountId,selected=teammate.value;
    const controller=new AbortController(),current=()=>pending===controller&&active()&&view?.accountId===accountId;
    pending=controller;paint();tell('Отправляю заявку…');
    const deadline=setTimeout(()=>controller.abort(),7000);
    try{
      const answer=await fetch(endpoint+'register',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(accountId)},
        body:JSON.stringify({teammate:selected})});
      if(!current())return;
      if(!answer.ok){
        const failure=await answer.json().catch(()=>null);
        if(!current())return;
        if([401,403].includes(answer.status)||failure?.error==='clan_cup_account_changed'){discard(true);return;}
        stale=true;
        tell('Заявка не подтверждена. Обнови кубок: набор или состав клана мог измениться.');
        return;
      }
      const raw=await answer.json();
      if(!current())return;
      if(raw&&Object.hasOwn(raw,'accountId')&&raw.accountId!==accountId){discard(true);return;}
      const next=checkedView(raw);
      if(!next||next.entry?.teammate!==selected)throw Error('clan_cup_unconfirmed');
      show(next);
      if(next.state!=='bracket')tell('Заявка принята.');
      else await refreshBracket(controller,accountId,current);
    }catch{
      if(current()){
        stale=true;tell('Сервер не подтвердил заявку. Сначала обнови кубок.');
      }
    }finally{
      clearTimeout(deadline);
      if(pending===controller){pending=null;paint();}
    }
  }
  async function confirmConsent(revoking=false){
    if(revoking?!canWithdraw():!canConsent())return;
    const owner=view.accountId, {game,challengeId}=consent;
    const controller=new AbortController(),current=()=>active()&&pending===controller&&view?.accountId===owner&&
      consent?.game===game&&consent.challengeId===challengeId;
    pending=controller;consentNotice=revoking?'Отзываю согласие…':'Отправляю согласие…';paint();
    const deadline=setTimeout(()=>controller.abort(),7000);
    try{
      const answer=await fetch(endpoint+(revoking?'withdraw':'consent'),{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(owner)},
        body:JSON.stringify({game,challengeId})});
      if(!current())return;
      const raw=await answer.json().catch(()=>null);
      if(!current())return;
      if(answer.status===401||raw?.error==='clan_cup_account_changed'||
        raw&&Object.hasOwn(raw,'accountId')&&raw.accountId!==owner){discard(true);return;}
      if(!answer.ok)throw Error('clan_cup_consent_unconfirmed');
      const next=checkedConsent(raw,owner);
      if(revoking&&next===null){
        clearConsent();tell('Согласие отозвано. Для кубка нужен новый вызов.');
        return;
      }
      if(next?.game!==game||next.challengeId!==challengeId||!next.myConsent)throw Error('clan_cup_consent_unconfirmed');
      consent=next;consentNotice='';
    }catch{
      if(current()){
        consentRefreshOnly=true;
        consentNotice='Согласие не подтверждено. Нажми «Обновить кубок» и проверь актуальный вызов.';
      }
    }finally{
      clearTimeout(deadline);
      if(pending===controller){pending=null;paint();}
    }
  }
  consentSend.addEventListener('click',()=>void confirmConsent());
  withdraw.addEventListener('click',()=>void confirmConsent(true));

  async function cupDraft(send=false){
    if(!draftEnabled||!active()||stale||pending||view?.state!=='bracket'||!view.entry||send&&!draft)return;
    const owner=view.accountId,entry=view.entry,loaded=draft;
    const controller=new AbortController(),current=()=>pending===controller&&active()&&view?.accountId===owner;
    pending=controller;draft=null;draftNotice=send?'Отправляю вызов…':'Загружаю черновик…';paint();
    const timeout=setTimeout(()=>controller.abort(),5500);
    try{
      const options={credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,
        headers:{'X-Snake-Account-Id':String(owner)}};
      if(send){
        options.method='POST';options.headers['Content-Type']='application/json';
        options.body=JSON.stringify({game:String(loaded.game),opponentTag:loaded.opponentTag});
      }
      const response=await fetch(endpoint+(send?'draft/send':'draft'),options);
      if(!current())return;
      const raw=await response.json().catch(()=>null);
      if(!current())return;
      if(response.status===401||raw?.error==='clan_cup_account_changed'){discard(true);return;}
      if(!response.ok)throw Error('clan_cup_draft_unconfirmed');
      if(send){
        if(raw?.accountId!==owner||raw?.challenge?.state!=='pending'||raw.challenge.opponentTag!==loaded.opponentTag)
          throw Error('clan_cup_draft_unconfirmed');
        draftNotice='Вызов отправлен. Соперник должен подтвердить состав.';
      }else{
        if(raw?.accountId!==owner)throw Error('clan_cup_draft_scope');
        if(raw.draft===null){draftNotice='Сейчас нет подходящего вызова. Черновик доступен действующему капитану.';return;}
        const d=raw.draft;
        const pair=d?.game===3?progress?.[3]?.teams:
          d?.game===1||d?.game===2?view.semifinalists.slice((d.game-1)*2,d.game*2):null;
        if(d?.captain!==entry.captain||d?.teammate!==entry.teammate||!tag(d?.opponentTag)||
          d.opponentTag===entry.tag||!pair?.includes(entry.tag)||!pair.includes(d.opponentTag))
          throw Error('clan_cup_draft_invalid');
        draft=d;draftNotice='Соперник ['+d.opponentTag+']. Твой состав: '+d.captain+' и '+d.teammate+'.';
      }
    }catch{
      if(current())draftNotice=send?'Вызов не подтверждён. Обнови черновик перед повтором.':'Не удалось подготовить вызов. Попробуй обновить.';
    }finally{
      clearTimeout(timeout);
      if(pending===controller){pending=null;paint();}
    }
  }
  draftLoad.addEventListener('click',()=>void cupDraft());
  draftSend.addEventListener('click',()=>void cupDraft(true));
  teammate.addEventListener('change',paint);
  form.addEventListener('submit',event=>{event.preventDefault();void register();});
  refresh.addEventListener('click',()=>void load());
  window.addEventListener('message',event=>{
    const accountFrame=get('shell-profile-frame');
    if(event.origin===location.origin&&event.source===accountFrame?.contentWindow&&event.data?.type==='snake-account-changed')
      discard(true);
  });
  document.addEventListener('visibilitychange',()=>{
    if(!active())discard(true);
    else if(needRead){needRead=false;void load();}
  });
  if(lobby)new MutationObserver(()=>{
    if(!active())discard(true);
    else if(needRead||!view){needRead=false;void load();}
  }).observe(lobby,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('focus',()=>{
    if(active()&&needRead){needRead=false;void load();}
  });
  window.addEventListener('pagehide',()=>discard());
  window.addEventListener('pageshow',event=>{if(event.persisted)discard(true);});
  setInterval(()=>{
    if(active()&&!stale&&!pending&&(view?.state==='registration'||
      view?.state==='bracket'&&(cupPlayEnabled||consentEnabled&&!consentRefreshOnly)))void load(true);
  },6500);
  paint();void load();
}
const panel=document.getElementById('clan-cup');
if(panel)mountCup(panel);
