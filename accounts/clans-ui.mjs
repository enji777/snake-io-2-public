import {recoveryPanelIdentity,observeRecoveryPanelIdentity} from '/panel.js';

const el=id=>document.getElementById(id);
const section=el('clans');
if(section)bindClans(section);

function checkedProjection(value){
  const validText=(v,limit)=>typeof v==='string'&&v.length>0&&[...v].length<=limit&& !/[\p{Cc}\p{Cf}]/u.test(v);
  const title=v=>v&&validText(v.name,32)&&typeof v.tag==='string'&&/^[A-Z0-9]{2,6}$/.test(v.tag);
  const role=v=>v==='owner'||v==='member';
  const invitationId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v)||
    Number.isSafeInteger(v)&&v>0;
  if(!value||!Array.isArray(value.invites)||value.invites.length>12||
     !value.invites.every(v=>title(v)&&invitationId(v.id))||
     value.clan!==null&&(!title(value.clan)||!role(value.clan.role)||
       !Array.isArray(value.clan.members)||value.clan.members.length<1||value.clan.members.length>20||
       !value.clan.members.every(v=>v&&validText(v.name,24)&&role(v.role))))throw Error('clan_bad_projection');
  return value;
}

function bindClans(section){
  const endpoint='/api/account/clan', title=el('clan-title'), status=el('clan-status');
  const create=el('clan-create'), invite=el('clan-invite'), leave=el('clan-leave');
  const refresh=el('clan-refresh'), roster=el('clan-members'), invitations=el('clan-invitations');
  const invitationTitle=el('clan-invitation-title'),membersTitle=el('clan-members-title');
  const membersFilter=el('clan-members-filter'),membersQuery=el('clan-members-query'),membersNote=el('clan-members-filter-note');
  let lastRosterTag=null;
  const dialog=el('clan-leave-dialog'), heading=el('clan-leave-title');
  const rosterDialog=el('clan-roster-confirm'), rosterAccept=el('clan-roster-accept');
  const nav=el('profile-links'), link=document.createElement('a');
  link.href='#clan-title';link.textContent='Кланы';link.hidden=true;
  if(nav){nav.classList.add('clan-nav');nav.insertBefore(link,nav.querySelector('a[href="#account-settings-title"]'));}
  let identity, flight=null, projection=null, painted=null, stale=false, leaveApproval=null, rosterApproval=null;
  const rosterActions=new Map(), inviteActions=new Map();
  const management={
    transfer:{button:'Передать главенство',description:' станет главой клана. Ты останешься участником, но больше не сможешь управлять составом.'},
    remove:{button:'Исключить',description:' покинет клан. Чтобы вернуться, ему понадобится новое приглашение.'}
  };
  const actionKey=(action,username)=>action+':'+username;
  const say=message=>{status.textContent=message;};
  const known={
    invalid_clan_name:'Название: от 3 до 32 символов. Подойдут буквы, цифры, пробелы, дефис и подчёркивание.',
    invalid_clan_tag:'Тег: от 2 до 6 латинских букв или цифр.',
    clan_exists:'Клан с таким названием или тегом уже есть.',
    already_in_clan:'Ты уже состоишь в клане. Обнови данные.',
    clan_owner_required:'Управлять составом может только глава клана. Обнови данные.',
    clan_owner_cannot_leave:'Глава пока не может выйти из клана.',
    clan_invite_unavailable:'Не удалось пригласить этого игрока. Проверь имя аккаунта и попробуй позже.',
    clan_full:'В клане больше нет мест.',
    clan_invite_expired:'Это приглашение больше не действует. Обнови список.',
    not_in_clan:'Ты уже не в клане. Обнови данные.',
    clan_account_changed:'Аккаунт сменился. Обнови профиль.',
    clan_membership_changed:'Твой клан изменился. Обнови данные и проверь состав.',
    login_required:'Войди в аккаунт снова.',
    origin_rejected:'Не удалось проверить источник запроса. Обнови страницу.',
    account_maintenance:'Кланы временно недоступны из-за обслуживания.',
    clan_unavailable:'Кланы временно недоступны. Обнови данные позже.',
    staging_access_required:'Доступ к проверочной сборке истёк. Открой игру и войди снова.'
  };
  const reread=new Set(['already_in_clan','clan_owner_required','clan_owner_cannot_leave','clan_full',
    'clan_invite_expired','not_in_clan','clan_account_changed','clan_membership_changed',
    'login_required','origin_rejected','account_maintenance','clan_unavailable','staging_access_required']);
  const available=()=>identity===recoveryPanelIdentity()&&identity?.accountId>0&&
    !section.hidden&&!document.hidden;
  const canWrite=()=>available()&&!flight&&!stale&&projection!==null;
  const closeLeave=(restore=false)=>{
    leaveApproval=null;
    if(dialog.open)dialog.close();
    if(restore&&available()&&!leave.hidden)leave.focus({preventScroll:true});
  };
  const rosterApprovalStillMatches=approval=>approval&&approval.scope===identity&&
    projection?.clan?.role==='owner'&&projection.clan.tag===approval.tag&&
    projection.clan.members.some(member=>member.role==='member'&&member.name===approval.username);
  const closeRoster=(restore=false)=>{
    const prior=rosterApproval;
    rosterApproval=null;
    if(rosterDialog.open)rosterDialog.close();
    if(restore&&prior&&prior.scope===identity&&available()){
      const target=rosterActions.get(actionKey(prior.action,prior.username))??title;
      target.focus({preventScroll:true});
    }
  };
  const openRoster=(action,username)=>{
    if(!canWrite()||rosterDialog.open)return;
    const candidate={action,username,scope:identity,tag:projection.clan?.tag};
    if(!rosterApprovalStillMatches(candidate))return;
    const spec=management[action];
    el('clan-roster-title').textContent=spec.button+' · '+username+'?';
    el('clan-roster-description').textContent=username+spec.description;
    rosterAccept.textContent=spec.button;
    rosterApproval=candidate;
    rosterDialog.showModal();
  };
  const currentInboxCount=()=>!stale&&!projection?.clan?(projection?.invites?.length??0):0;
  const updateBusy=()=>{
    const count=currentInboxCount();
    const label=count?'Кланы · '+count:'Кланы';
    if(link.textContent!==label)link.textContent=label;
    const destination=count&&invitationTitle?'#clan-invitation-title':'#clan-title';
    if(link.getAttribute('href')!==destination)link.href=destination;
    const described=count?'Кланы: входящих приглашений '+count:null;
    if(link.getAttribute('aria-label')!==described){
      if(described)link.setAttribute('aria-label',described);else link.removeAttribute('aria-label');
    }
    section.setAttribute('aria-busy',String(Boolean(flight)));
    refresh.setAttribute('aria-disabled',String(Boolean(flight)));
    const block=String(Boolean(flight)||stale||projection===null);
    section.querySelectorAll('#clan-create button,#clan-invite button,#clan-leave,[data-clan-accept],[data-clan-transfer],[data-clan-remove],#clan-roster-accept')
      .forEach(b=>b.setAttribute('aria-disabled',block));
  };
  const filterMembers=()=>{
    if(!membersFilter||!membersQuery||!membersNote)return;
    const raw=membersQuery.value.normalize('NFC').trim().toLocaleLowerCase('ru').replace(/ё/g,'е');
    const nodes=[...roster.children];let hits=0;
    for(const row of nodes){
      row.hidden=Boolean(raw&&!row.dataset.clanMember.includes(raw));
      if(!row.hidden)hits++;
    }
    const show=Boolean(projection?.clan&&(nodes.length>=2||raw));
    membersFilter.hidden=!show;membersNote.hidden=!(show&&raw);
    const label=membersNote.hidden?'':hits?'Найдено: '+hits+' из '+nodes.length+'.':'Участников с таким именем нет.';
    if(membersNote.textContent!==label)membersNote.textContent=label;
  };
  membersQuery?.addEventListener('input',filterMembers);
  const draw=()=>{
    const signature=JSON.stringify(projection);
    if(signature===painted){updateBusy();return;}
    if(rosterApproval&&!rosterApprovalStillMatches(rosterApproval))closeRoster(true);
    const focus=document.activeElement, focusInList=invitations.contains(focus), focusInRoster=roster.contains(focus);
    const rosterFocusKey=[...rosterActions].find(([,node])=>node===focus)?.[0];
    const inviteFocusKey=focusInList?focus.dataset.clanAccept:null;
    painted=signature;
    const clan=projection?.clan??null;
    const rosterTag=clan?.tag??null;
    if(lastRosterTag!==rosterTag&&membersQuery)membersQuery.value='';
    lastRosterTag=rosterTag;
    if(membersTitle){
      const label=clan?'Состав клана: '+clan.members.length:'Состав клана';
      if(membersTitle.textContent!==label)membersTitle.textContent=label;
    }
    el('clan-empty').hidden=projection===null||Boolean(clan);
    el('clan-current').hidden=!clan;
    invite.hidden=clan?.role!=='owner';
    leave.hidden=clan?.role!=='member';
    el('clan-name').textContent=clan?'['+clan.tag+'] '+clan.name:'';
    roster.replaceChildren();rosterActions.clear();
    for(const member of clan?.members??[]){
      const row=document.createElement('li'), summary=document.createElement('span'),
        name=document.createElement('bdi'), rank=document.createElement('small');
      row.dataset.clanMember=member.name.normalize('NFC').toLocaleLowerCase('ru').replace(/ё/g,'е');
      summary.className='clan-roster-identity';
      name.textContent=member.name;rank.textContent=member.role==='owner'?'Глава':'Участник';
      summary.append(name,rank);row.append(summary);
      if(clan.role==='owner'&&member.role==='member'){
        const actions=document.createElement('div');actions.className='clan-roster-actions';
        for(const [action,spec] of Object.entries(management)){
          const control=document.createElement('button');control.type='button';control.className='secondary';
          control.textContent=spec.button;
          control.setAttribute('aria-label',spec.button+' · '+member.name);
          control.setAttribute('aria-haspopup','dialog');
          control.dataset[action==='transfer'?'clanTransfer':'clanRemove']=member.name;
          control.addEventListener('click',()=>openRoster(action,member.name));
          rosterActions.set(actionKey(action,member.name),control);actions.append(control);
        }
        row.append(actions);
      }
      roster.append(row);
    }
    filterMembers();
    const incoming=projection?.invites??[];
    el('clan-invitation-panel').hidden=projection===null||Boolean(clan);
    el('clan-invitation-empty').hidden=Boolean(incoming.length);
    if(invitationTitle){
      const label=incoming.length?'Приглашения в кланы: '+incoming.length:'Приглашения в кланы';
      if(invitationTitle.textContent!==label)invitationTitle.textContent=label;
    }
    invitations.replaceChildren();inviteActions.clear();
    for(const entry of incoming){
      const row=document.createElement('li'), name=document.createElement('span'), accept=document.createElement('button');
      name.textContent='['+entry.tag+'] '+entry.name;accept.type='button';accept.className='secondary';
      accept.textContent='Принять';accept.setAttribute('aria-label','Принять приглашение в клан '+entry.name);
      accept.dataset.clanAccept=String(entry.id);
      inviteActions.set(accept.dataset.clanAccept,accept);
      accept.addEventListener('click',()=>{if(canWrite()&&!projection.clan)void request('/accept',{id:entry.id});});
      row.append(name,accept);invitations.append(row);
    }
    updateBusy();
    if(!section.hidden&&focusInRoster&&!focus.isConnected){
      const equivalent=rosterActions.get(rosterFocusKey);
      (equivalent&&!equivalent.closest('li')?.hidden?equivalent:
        membersFilter&&!membersFilter.hidden&&membersQuery?membersQuery:title).focus({preventScroll:true});
    }else if(!section.hidden&&focusInList&&!focus.isConnected){
      (inviteActions.get(inviteFocusKey)??title).focus({preventScroll:true});
    }else if(!section.hidden&&((focus===leave&&leave.hidden)||
      (create.contains(focus)&&el('clan-empty').hidden)||(invite.contains(focus)&&invite.hidden)))title.focus({preventScroll:true});
  };
  async function request(path='',body){
    const writing=body!==undefined;
    if(!available()||flight||(writing&&!canWrite()))return;
    const scope=identity, controller=new AbortController();
    const current=()=>flight===controller&&scope===recoveryPanelIdentity()&&scope===identity;
    const timer=setTimeout(()=>controller.abort(),6000);
    flight=controller;
    say(writing?'Подтверждаю действие…':'Загружаю кланы…');
    updateBusy();
    try{
      const headers={'X-Snake-Account-Id':String(scope.accountId)};
      const method=writing?'POST':'GET';
      if(writing)headers['Content-Type']='application/json';
      const reply=await fetch(endpoint+path,{method,headers,cache:'no-store',credentials:'same-origin',redirect:'error',
        signal:controller.signal,...(writing?{body:JSON.stringify(body)}:{})});
      const data=await reply.json();
      if(!current())return;
      if(!reply.ok)throw Error(data?.error??'clan_unavailable');
      if(reply.headers.get('X-Snake-Account-Id')!==headers['X-Snake-Account-Id'])throw Error('clan_account_changed');
      projection=checkedProjection(data);
      stale=false;draw();
      if(writing){
        if(path==='')create.reset();
        if(path==='/invite')invite.reset();
      }
      say(writing?({'':'Клан создан.','/invite':'Приглашение отправлено.',
         '/accept':'Ты вступил в клан.','/leave':'Ты покинул клан.',
         '/transfer':'У клана новый глава. Ты остался участником.','/remove':'Игрок исключён из клана.'})[path]:'');
    }catch(error){
      if(!current())return;
      const code=error?.message;
      const recognized=Object.hasOwn(known,code);
      if(!writing||!recognized||reread.has(code))stale=true;
      if(code==='clan_account_changed'||code==='login_required'||code==='staging_access_required'){
        projection=null;draw();
      }
      say(recognized?known[code]:writing?'Не удалось подтвердить действие. Сначала обнови кланы.':'Не удалось загрузить кланы. Попробуй обновить список.');
    }finally{
      clearTimeout(timer);
      if(current()){flight=null;updateBusy();}
    }
  }
  create.addEventListener('submit',event=>{
    event.preventDefault();
    if(!canWrite()||projection.clan)return;
    const data=new FormData(create);
    void request('',{name:String(data.get('name')).trim(),tag:String(data.get('tag')).trim().toUpperCase()});
  });
  invite.addEventListener('submit',event=>{
    event.preventDefault();
    if(!canWrite()||projection.clan?.role!=='owner')return;
    void request('/invite',{username:String(new FormData(invite).get('username')).trim()});
  });
  refresh.addEventListener('click',()=>void request());
  leave.addEventListener('click',()=>{
    if(!canWrite()||projection.clan?.role!=='member'||dialog.open)return;
    const {name,tag}=projection.clan;
    heading.textContent='Покинуть клан «'+name+'»?';
    leaveApproval={scope:identity,tag};
    dialog.showModal();
  });
  el('clan-leave-cancel').addEventListener('click',()=>closeLeave(true));
  dialog.addEventListener('cancel',event=>{event.preventDefault();closeLeave(true);});
  el('clan-leave-accept').addEventListener('click',()=>{
    const confirmation=leaveApproval;
    if(!canWrite()||!confirmation||confirmation.scope!==identity||projection.clan?.role!=='member'||
       projection.clan.tag!==confirmation.tag){closeLeave();return;}
    closeLeave(true);
    void request('/leave',{tag:confirmation.tag});
  });
  el('clan-roster-cancel').addEventListener('click',()=>closeRoster(true));
  rosterDialog.addEventListener('cancel',event=>{event.preventDefault();closeRoster(true);});
  rosterAccept.addEventListener('click',()=>{
    const approval=rosterApproval;
    if(!canWrite()||!rosterDialog.open||!rosterApprovalStillMatches(approval)){closeRoster();return;}
    closeRoster(true);
    void request('/'+approval.action,{tag:approval.tag,username:approval.username});
  });
  link.addEventListener('click',event=>{
    if(event.defaultPrevented||event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    if(!available())return;
    event.preventDefault();
    const target=currentInboxCount()&&invitationTitle?invitationTitle:title;
    target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'instant'});
  });
  const switchIdentity=()=>{
    const next=recoveryPanelIdentity();
    if(next===identity)return;
    const priorFocus=section.contains(document.activeElement);
    identity=next;flight?.abort();flight=null;projection=null;stale=false;
    if(membersQuery)membersQuery.value='';
    closeLeave();closeRoster();create.reset();invite.reset();say('');
    section.hidden=!(next.accountId>0);link.hidden=section.hidden;draw();
    if(!section.hidden)void request();
    else if(priorFocus)queueMicrotask(()=>{
      if(identity===next&&!next.accountId)el('auth')?.querySelector('[name=username]')?.focus({preventScroll:true});
    });
  };
  observeRecoveryPanelIdentity(switchIdentity);
  switchIdentity();
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){closeLeave();closeRoster();return;}
    if(projection===null&&!stale)void request();
  });
}
