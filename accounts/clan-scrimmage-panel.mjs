import {recoveryPanelIdentity,observeRecoveryPanelIdentity} from '/panel.js';

const endpoint='/api/account/clan/challenges';
const validTag=tag=>typeof tag==='string'&&/^[A-Z0-9]{2,6}$/.test(tag);
const validName=name=>typeof name==='string'&&/^[A-Za-z0-9_]{3,24}$/.test(name);
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const validTime=stamp=>Number.isSafeInteger(stamp)&&stamp>=0&&stamp<=8640000000000000;
const dateFmt=new Intl.DateTimeFormat('ru',{dateStyle:'short',timeStyle:'short',timeZone:'UTC'});
const distinct=names=>new Set(names.map(s=>s.toLowerCase())).size===names.length;

function checkView(value){
  if(!value||!Array.isArray(value.roster)||value.roster.length>20)throw Error('clan_challenge_invalid_response');
  if(value.clan===null){
    if(value.roster.length||value.challenge!==null)throw Error('clan_challenge_invalid_response');
    return {clan:null,roster:[],challenge:null};
  }
  const {name,tag,role}=value.clan??{};
  if(typeof name!=='string'||[...name].length<3||[...name].length>32||/[\p{Cc}\p{Cf}]/u.test(name)||
    !validTag(tag)||!['owner','member'].includes(role))throw Error('clan_challenge_invalid_response');
  const roster=Array.from(value.roster,player=>player?.name);
  if(!roster.every(validName)||!distinct(roster))throw Error('clan_challenge_invalid_response');
  if(value.challenge===null)return {clan:{name,tag,role},roster,challenge:null};
  const {id,state,outgoing,opponentTag,ownRoster,opponentRoster,expiresAt}=value.challenge??{};
  if(!validId(id)||!['pending','ready'].includes(state)||typeof outgoing!=='boolean'||!validTag(opponentTag)||
    opponentTag===tag||!validTime(expiresAt)||!Array.isArray(ownRoster)||!Array.isArray(opponentRoster)||
    ownRoster.length!==(state==='ready'||outgoing?2:0)||opponentRoster.length!==(state==='ready'||!outgoing?2:0)||
    !ownRoster.every(validName)||!opponentRoster.every(validName)||!distinct(ownRoster)||!distinct(opponentRoster))
    throw Error('clan_challenge_invalid_response');
  return {clan:{name,tag,role},roster,challenge:{id,state,outgoing,opponentTag,ownRoster,opponentRoster,expiresAt}};
}

function mount(panel){
  const el=id=>document.getElementById(id);
  const title=el('clan-scrimmage-title'), status=el('clan-scrimmage-status'), refresh=el('clan-scrimmage-refresh');
  const create=el('clan-scrimmage-create'),accept=el('clan-scrimmage-accept'),cancel=el('clan-scrimmage-cancel');
  const createButton=el('clan-scrimmage-create-submit'),acceptButton=el('clan-scrimmage-accept-submit');
  const tagInput=el('clan-scrimmage-opponent-tag'),challengeBlock=el('clan-scrimmage-challenge');
  const rivalTag=el('clan-scrimmage-opponent'),expiry=el('clan-scrimmage-expires'),expiryLine=el('clan-scrimmage-expiration');
  const own=el('clan-scrimmage-own-roster'),opponent=el('clan-scrimmage-opponent-roster');
  const confirm=el('clan-scrimmage-cancel-dialog'),confirmTitle=el('clan-scrimmage-cancel-title');
  const confirmButton=el('clan-scrimmage-cancel-accept');
  const controls=[...panel.querySelectorAll('select[name=first],select[name=second]')];
  let scope,view=null,flight=null,stale=true,unavailable=false,approval=null,readAgain=false;
  let rosterKey='',teamsKey='',notice='',clanStamp='';
  const tell=(text)=>{notice=text;};
  const setText=(node,text)=>{if(node.textContent!==text)node.textContent=text;};
  const currentUser=()=>scope===recoveryPanelIdentity()&&scope?.accountId>0;
  const canWrite=()=>currentUser()&&!document.hidden&&!panel.hidden&&!flight&&!stale&&view?.clan?.role==='owner';
  const disable=(node,on)=>node.setAttribute('aria-disabled',String(Boolean(on)));
  const lineup=(form)=>[form.elements.first.value,form.elements.second.value];
  const knownPair=(first,second)=>validName(first)&&validName(second)&&
    first.toLowerCase()!==second.toLowerCase()&&view?.roster.includes(first)&&view.roster.includes(second);

  function closeCancel(restore=false){
    approval=null;
    if(confirm.open)confirm.close();
    if(restore&&currentUser()&&!document.hidden&&!cancel.hidden)cancel.focus({preventScroll:true});
  }
  function paintList(node,names){
    const fragment=document.createDocumentFragment();
    for(const name of names){
      const li=document.createElement('li'),text=document.createElement('bdi');
      text.textContent=name;li.append(text);fragment.append(li);
    }
    node.replaceChildren(fragment);
  }
  function paintOptions(roster){
    const key=JSON.stringify(roster);
    if(key===rosterKey)return;
    rosterKey=key;
    for(const select of controls){
      const previous=select.value;
      const fallback=document.createElement('option');
      fallback.value='';fallback.textContent='Выбери игрока';
      fallback.disabled=true;fallback.defaultSelected=true;
      const options=roster.map(name=>{const option=document.createElement('option');option.value=name;option.textContent=name;return option;});
      select.replaceChildren(fallback,...options);
      select.value=roster.includes(previous)?previous:'';
    }
  }
  function draw(){
    const focused=document.activeElement,scopeVisible=currentUser();
    panel.hidden=!(scopeVisible&&(view?.clan||unavailable));
    const clan=view?.clan,owner=clan?.role==='owner',challenge=view?.challenge??null,roster=view?.roster??[];
    const canPick=owner&&roster.length>=2;
    create.hidden=!canPick||Boolean(challenge);
    accept.hidden=!canPick||challenge?.state!=='pending'||challenge.outgoing;
    cancel.hidden=!owner||!challenge;
    challengeBlock.hidden=!challenge;
    expiryLine.hidden=!challenge;
    if(challenge){
      setText(rivalTag,'Клан соперника: ['+challenge.opponentTag+']');
      expiry.dateTime=new Date(challenge.expiresAt).toISOString();
      setText(expiry,dateFmt.format(challenge.expiresAt)+' UTC');
    }else{
      setText(rivalTag,'');expiry.removeAttribute('datetime');setText(expiry,'');
    }
    if(approval&&(!owner||challenge?.id!==approval.id||clan.tag!==approval.ownTag))closeCancel();
    paintOptions(roster);
    const ownNames=challenge?.ownRoster??[],opponentNames=challenge?.opponentRoster??[];
    const key=JSON.stringify([ownNames,opponentNames]);
    if(key!==teamsKey){
      teamsKey=key;paintList(own,ownNames);paintList(opponent,opponentNames);
    }
    el('clan-scrimmage-own-empty').hidden=Boolean(ownNames.length);
    el('clan-scrimmage-opponent-empty').hidden=Boolean(opponentNames.length);
    const writable=canWrite();
    disable(createButton,!writable||!knownPair(...lineup(create))||
      !validTag(tagInput.value.trim().toUpperCase())||tagInput.value.trim().toUpperCase()===clan?.tag);
    disable(acceptButton,!writable||!knownPair(...lineup(accept)));
    disable(cancel,!writable);
    disable(refresh,Boolean(flight));
    disable(confirmButton,!writable);
    const description=challenge?.state==='ready'?'Составы подтверждены. Матч ещё не запущен.':
      challenge?.state==='pending'?(challenge.outgoing?'Вызов отправлен. Ждём состав соперника.':
        owner?(canPick?'Получен вызов. Выбери двоих и подтверди состав.':
          'Получен вызов. Для ответа нужны два игрока в твоём клане.'):'Главе клана нужно подтвердить состав.'):
      owner?(canPick?'Выбери двоих из своего клана и укажи тег соперника.':'Для вызова нужны два игрока в твоём клане.'):
        'Отправлять, подтверждать и отменять вызовы может только глава клана.';
    setText(status,notice||description);
    if(scopeVisible&&!panel.hidden&&panel.contains(focused)&&focused.closest('[hidden]'))
      title.focus({preventScroll:true});
  }

  const writeErrors=new Map([
    ['invalid_request','Проверь тег соперника и выбери двух разных игроков из своего клана.'],
    ['clan_owner_required','Управлять вызовами может только глава клана. Обновляю данные.'],
    ['clan_challenge_unavailable','Вызов или выбранный состав больше не доступен. Обновляю данные.'],
  ]);
  async function request(path='',data,announce=''){
    const writing=data!==undefined;
    if(!currentUser()||document.hidden||flight||writing&&!canWrite())return;
    const lease=scope,owner=String(lease.accountId),controller=new AbortController(),stamp={controller,writing};
    const deadline=setTimeout(()=>controller.abort(),6000);
    const same=()=>scope===lease&&flight===stamp&&currentUser();
    let reconcile=false;
    flight=stamp;
    tell(writing?'Подтверждаю действие…':'Обновляю вызовы…');
    draw();
    try{
      const answer=await fetch(endpoint+path,{method:writing?'POST':'GET',credentials:'same-origin',cache:'no-store',
        redirect:'error',signal:controller.signal,headers:{'X-Snake-Account-Id':owner,
        ...(writing?{'Content-Type':'application/json'}:{})},...(writing?{body:JSON.stringify(data)}:{})});
      if(!same())return;
      if(!answer.ok){
        const body=await answer.json().catch(()=>null);
        if(!same())return;
        if(writing&&[403,409].includes(answer.status)&&['clan_owner_required','clan_challenge_unavailable'].includes(body?.error)){
          stale=true;reconcile=true;tell(writeErrors.get(body.error));return;
        }
        if(answer.status===401||body?.error==='clan_account_changed'||body?.error==='staging_access_required'){
          view=null;stale=true;unavailable=true;tell('Профиль сменился или недоступен. Проверь вход в аккаунт.');draw();return;
        }
        if(writing&&body?.error==='invalid_request'){tell(writeErrors.get('invalid_request'));return;}
        throw Error('clan_challenge_unavailable');
      }
      if(answer.headers.get('X-Snake-Account-Id')!==owner){
        view=null;stale=true;unavailable=true;tell('Профиль сменился. Проверь вход в аккаунт.');draw();return;
      }
      const nextView=checkView(await answer.json());
      if(!same())return;
      if(writing){
        const challenge=nextView.challenge;
        const exactPair=challenge?.ownRoster?.includes(data.first)&&challenge.ownRoster.includes(data.second);
        if(nextView.clan?.tag!==view.clan.tag||nextView.clan.role!=='owner'||
          path===''&&(challenge?.state!=='pending'||!challenge.outgoing||challenge.opponentTag!==data.opponentTag||!exactPair)||
          path==='/accept'&&(challenge?.state!=='ready'||challenge.id!==data.id||!exactPair)||
          path==='/cancel'&&challenge!==null)throw Error('clan_challenge_unconfirmed');
      }
      view=nextView;stale=false;unavailable=false;
      if(writing&&path==='')create.reset();
      if(writing&&path==='/accept')accept.reset();
      tell(announce);draw();
    }catch{
      if(!same())return;
      stale=true;unavailable=view===null;
      tell(writing?'Сервер не подтвердил действие. Сначала обнови вызовы.':'Не удалось загрузить вызовы. Попробуй обновить список.');
      draw();
    }finally{
      clearTimeout(deadline);
      if(flight===stamp){
        flight=null;draw();
        if((reconcile||readAgain)&&currentUser()&&!document.hidden){
          readAgain=false;void request();
        }
      }
    }
  }

  tagInput.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing)event.preventDefault();});
  for(const form of [create,accept]){
    form.addEventListener('input',draw);form.addEventListener('change',draw);
  }
  create.addEventListener('submit',event=>{
    event.preventDefault();
    if(!canWrite()||create.hidden||view.challenge)return;
    const [first,second]=lineup(create),opponentTag=tagInput.value.trim().toUpperCase();
    if(!knownPair(first,second)||!validTag(opponentTag)||opponentTag===view.clan.tag){
      tell(writeErrors.get('invalid_request'));draw();return;
    }
    void request('',{opponentTag,first,second});
  });
  accept.addEventListener('submit',event=>{
    event.preventDefault();
    if(!canWrite()||accept.hidden||view.challenge?.state!=='pending'||view.challenge.outgoing)return;
    const [first,second]=lineup(accept);
    if(!knownPair(first,second)){tell(writeErrors.get('invalid_request'));draw();return;}
    void request('/accept',{id:view.challenge.id,first,second});
  });
  cancel.addEventListener('click',()=>{
    if(!canWrite()||cancel.hidden||!view.challenge||confirm.open||typeof confirm.showModal!=='function')return;
    approval={scope,id:view.challenge.id,ownTag:view.clan.tag};
    setText(confirmTitle,'Отменить вызов клану ['+view.challenge.opponentTag+']?');
    confirm.showModal();
  });
  confirm.addEventListener('cancel',event=>{event.preventDefault();closeCancel(true);});
  el('clan-scrimmage-cancel-dismiss').addEventListener('click',()=>closeCancel(true));
  confirmButton.addEventListener('click',()=>{
    const draft=approval,shown=confirm.open;
    closeCancel(true);
    if(!shown||!draft||!canWrite()||scope!==draft.scope||view.clan.tag!==draft.ownTag||view.challenge?.id!==draft.id)return;
    void request('/cancel',{id:draft.id},'Вызов отменён.');
  });
  refresh.addEventListener('click',()=>void request());

  function switchScope(){
    const next=recoveryPanelIdentity();
    if(scope===next)return;
    const priorFocus=panel.contains(document.activeElement);
    scope=next;flight?.controller.abort();flight=null;view=null;stale=true;unavailable=false;readAgain=false;
    closeCancel();create.reset();accept.reset();tell('');draw();
    if(currentUser())void request();
    else if(priorFocus)queueMicrotask(()=>{
      if(scope===next&&!next.accountId)el('auth')?.querySelector('[name=username]')?.focus({preventScroll:true});
    });
  }
  observeRecoveryPanelIdentity(switchScope);
  switchScope();

  // Clan and challenge panels share the account but have separate stores.
  // Read once when the adjacent clan interface confirms membership or role,
  // so creating/joining a clan does not need a page reload to show its card.
  const clanName=el('clan-name'),clanCurrent=el('clan-current'),clanInvite=el('clan-invite');
  if(clanName&&clanCurrent&&clanInvite){
    const watcher=new MutationObserver(()=>{
      const now=clanCurrent.hidden?'':clanName.textContent+'|'+clanInvite.hidden;
      if(clanStamp===now)return;
      clanStamp=now;
      if(!currentUser()||document.hidden)return;
      if(flight){readAgain=true;return;}
      void request();
    });
    watcher.observe(clanName,{childList:true,characterData:true,subtree:true});
    for(const node of [clanCurrent,clanInvite])watcher.observe(node,{attributes:true,attributeFilter:['hidden']});
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){closeCancel();return;}
    if(!currentUser())return;
    if(flight){readAgain=true;return;}
    readAgain=false;void request();
  });
}

const panel=document.getElementById('clan-scrimmage');
if(panel)mount(panel);
