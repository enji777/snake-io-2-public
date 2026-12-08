// The optional local standings card never uses login names as public aliases,
// stores no identity in the browser, and never retries a write automatically.
const byId=id=>document.getElementById(id);
const endpoint='/ranked/board';
const natural=value=>Number.isSafeInteger(value)&&value>=0;
const aliasOk=name=>typeof name==='string'&&[...name].length>=3&&[...name].length<=24&&
  /^[\p{L}\p{Nd}][\p{L}\p{Nd} _-]*[\p{L}\p{Nd}]$/u.test(name);
const fmt=new Intl.NumberFormat('ru');
const dateFmt=new Intl.DateTimeFormat('ru',{dateStyle:'short',timeStyle:'short',timeZone:'UTC'});

function checkedPage(value,offset){
  if(!value||typeof value.seasonId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(value.seasonId)||
    !Array.isArray(value.rows)||value.rows.length>25||
    !(value.nextOffset===null||natural(value.nextOffset)&&value.nextOffset>offset&&value.nextOffset<=1000))throw Error('ranked_board_invalid');
  let lastPlace=0;
  const rows=Array.from(value.rows,row=>{
    if(!row||!natural(row.place)||row.place<1||row.place<lastPlace||
      !aliasOk(row.displayName)||!Number.isSafeInteger(row.rating)||!natural(row.played)||row.played<10||
      !(row.updatedAt===null||natural(row.updatedAt)&&row.updatedAt<=8640000000000000))throw Error('ranked_board_invalid');
    const {place,displayName,rating,played,updatedAt}=row;
    lastPlace=place;
    return {place,displayName,rating,played,updatedAt};
  });
  const self=value.self;
  if(self!==null&&(!natural(self?.accountId)||self.accountId<1||
    !(self.displayName===null||aliasOk(self.displayName))))throw Error('ranked_board_invalid');
  return {seasonId:value.seasonId,rows,nextOffset:value.nextOffset,self:self===null?null:
    {accountId:self.accountId,displayName:self.displayName}};
}

function mountRankedBoard(board){
  const lobby=byId('lobby'), heading=byId('ranked-board-heading'), status=byId('ranked-board-status');
  const season=byId('ranked-board-season'),rows=byId('ranked-board-rows');
  const prev=byId('ranked-board-prev'),next=byId('ranked-board-next'),refresh=byId('ranked-board-refresh');
  const form=byId('ranked-board-alias-form'),alias=byId('ranked-board-alias'),save=byId('ranked-board-alias-save');
  const currentAlias=byId('ranked-board-alias-current'),withdraw=byId('ranked-board-alias-withdraw');
  const confirm=byId('ranked-board-withdraw-dialog'),confirmTitle=byId('ranked-board-withdraw-title');
  let page=null,pages=[0],flight=null,desiredRevision=0,deferredRead=false,stale=true,renderedKey='';
  let confirmDraft=null,draftOwner=null,draftSaved=null;
  const visible=()=>!document.hidden&&board.open&&!lobby?.hidden;
  const tell=text=>{if(status.textContent!==text)status.textContent=text;};
  const pageOffset=()=>pages.at(-1);
  const writable=()=>visible()&&page?.self&&!flight&&!stale;
  const disable=(node,on)=>node.setAttribute('aria-disabled',String(Boolean(on)));
  const normalized=()=>alias.value.normalize('NFC').trim().replace(/ +/g,' ');
  const closeConfirm=(refocus=false)=>{
    confirmDraft=null;
    if(confirm.open)confirm.close();
    if(refocus&&visible()&&!withdraw.hidden)withdraw.focus({preventScroll:true});
  };

  function draw(){
    const focused=document.activeElement,hasRows=Boolean(page?.rows.length);
    season.hidden=!page;
    season.textContent=page?'Сезон: '+page.seasonId:'';
    prev.hidden=pages.length<2;next.hidden=page?.nextOffset==null;
    rows.hidden=!hasRows;
    const updated=JSON.stringify(page?.rows??[]);
    if(updated!==renderedKey){
      renderedKey=updated;
      const content=document.createDocumentFragment();
      for(const row of page?.rows??[]){
        const node=document.createElement('li'), name=document.createElement('bdi'), metrics=document.createElement('p');
        name.textContent=row.displayName;node.value=row.place;node.dataset.place=String(row.place);
        metrics.className='mode-note';
        metrics.textContent='MMR: '+fmt.format(row.rating)+' · Матчи: '+fmt.format(row.played)+' · ';
        if(row.updatedAt===null)metrics.append('Дата не указана');
        else{
          const time=document.createElement('time');
          time.dateTime=new Date(row.updatedAt).toISOString();
          time.textContent=dateFmt.format(row.updatedAt)+' UTC';
          metrics.append('Обновлено: ',time);
        }
        node.append(name,metrics);content.append(node);
      }
      rows.replaceChildren(content);
    }
    const self=page?.self;
    form.hidden=!self;
    withdraw.hidden=self?.displayName==null;
    if(self){
      currentAlias.textContent=self.displayName===null?'Ты не отображаешься в таблице.':'Выбранный псевдоним: '+self.displayName;
      if(draftOwner!==self.accountId||draftSaved!==self.displayName){
        draftOwner=self.accountId;draftSaved=self.displayName;alias.value=self.displayName??'';
      }
    }else{
      currentAlias.textContent='';alias.value='';draftOwner=draftSaved=null;
    }
    disable(refresh,flight);disable(prev,flight);disable(next,flight);
    alias.readOnly=Boolean(flight)||stale;
    disable(save,!writable()||normalized()===self?.displayName);
    disable(withdraw,!writable());disable(byId('ranked-board-withdraw-accept'),!writable());
    if(focused&&board.contains(focused)&&((focused.hidden)||
      (form.hidden&&form.contains(focused)))){
      const fallback=[rows,refresh,heading].find(node=>!node.hidden&&node.getAttribute('aria-disabled')!=='true');
      fallback?.focus({preventScroll:true});
    }
  }

  function showPage(nextPage,newPages,copy=''){
    const hadSeason=page?.seasonId;
    page=nextPage;pages=newPages;stale=false;
    draw();
    tell(copy||(!page.rows.length?(pages.length>1?'На этой странице больше нет игроков. Вернись назад или обнови таблицу.':
      'Пока в этом сезоне нет игроков, открывших свой псевдоним.'):
      hadSeason&&hadSeason!==page.seasonId?'Таблица обновилась для нового сезона.':''));
  }

  async function fetchPage(offset,signal){
    const reply=await fetch(endpoint+(offset?'?offset='+offset:''),{
      cache:'no-store',credentials:'same-origin',redirect:'error',signal,
    });
    if(!reply.ok)throw Error('ranked_board_unavailable');
    return checkedPage(await reply.json(),offset);
  }
  async function load(newPages=[0],{moveFocus=false}={}){
    if(!visible()||flight)return;
    const controller=new AbortController(), stamp={controller,write:false};
    const revision=desiredRevision;
    const deadline=setTimeout(()=>controller.abort(),5000);
    const current=()=>flight===stamp&&revision===desiredRevision;
    flight=stamp;draw();tell('Загружаю таблицу…');
    try{
      let nextPage=await fetchPage(newPages.at(-1),controller.signal);
      if(!current())return;
      // Do not display a noninitial offset from a newly selected season.
      if(newPages.length>1&&page?.seasonId!==nextPage.seasonId){
        nextPage=await fetchPage(0,controller.signal);
        newPages=[0];
      }
      if(!current())return;
      showPage(nextPage,newPages);
      if(moveFocus&&visible()&&!rows.hidden)rows.focus();
    }catch{
      if(!current())return;
      stale=true;tell('Не удалось обновить таблицу. Можно попробовать ещё раз.');
    }finally{
      clearTimeout(deadline);
      if(flight===stamp){
        flight=null;draw();
        if(deferredRead&&visible()){deferredRead=false;void load();}
      }
    }
  }

  const errors=new Map([
    ['ranked_alias_invalid','Этот псевдоним нельзя использовать. Выбери другое имя, отличное от логина.'],
    ['ranked_alias_taken','Такой псевдоним уже занят. Попробуй другой.'],
    ['invalid_ranked_alias','Этот псевдоним нельзя использовать. Выбери другое имя, отличное от логина.'],
    ['ranked_alias_unavailable','Такой псевдоним уже занят. Попробуй другой.'],
  ]);
  async function writeAlias(name){
    if(!writable())return;
    const owner=page.self.accountId, revision=desiredRevision;
    const controller=new AbortController(),stamp={controller,write:true};
    const deadline=setTimeout(()=>controller.abort(),8000);
    const current=()=>flight===stamp&&revision===desiredRevision;
    flight=stamp;draw();tell(name?'Сохраняю псевдоним…':'Убираю псевдоним…');
    try{
      const answer=await fetch(endpoint+'/alias',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-Snake-Account-Id':String(owner)},
        body:JSON.stringify({displayName:name})});
      if(!current())return;
      if(!answer.ok){
        const body=await answer.json().catch(()=>null);
        if(!current())return;
        if(errors.has(body?.error)){tell(errors.get(body.error));return;}
        if(answer.status===401||answer.status===403||body?.error==='ranked_account_changed'){
          // Never retain private controls for an account whose scope changed.
          page=null;pages=[0];stale=true;draw();
          const authoritative=await fetchPage(0,controller.signal);
          if(current())showPage(authoritative,[0],'Профиль сменился. Показаны актуальные данные.');
          return;
        }
        throw Error('ranked_alias_unconfirmed');
      }
      // A successful HTTP answer is not proof of what is displayed now:
      // confirm it in a fresh account-scoped read before claiming success.
      const acknowledged=await answer.json().catch(()=>null);
      if(!current())return;
      const authoritative=await fetchPage(0,controller.signal);
      if(!current())return;
      const expectedAlias=name||null;
      const matches=acknowledged?.self?.accountId===owner&&acknowledged.self.displayName===expectedAlias&&
        authoritative.self?.accountId===owner&&authoritative.self.displayName===expectedAlias;
      showPage(authoritative,[0],matches?
        (name?'Псевдоним сохранён.':'Псевдоним убран из текущей таблицы. Рейтинг сохранён.'):
        'Не удалось подтвердить изменение для исходного профиля. Показаны актуальные данные.');
    }catch{
      if(!current())return;
      stale=true;tell('Сервер не подтвердил изменение. Сначала обнови таблицу.');
    }finally{
      clearTimeout(deadline);
      if(flight===stamp){
        flight=null;draw();
        if(deferredRead&&visible()){deferredRead=false;void load();}
      }
    }
  }

  prev.addEventListener('click',()=>{if(!prev.hidden)void load(pages.slice(0,-1),{moveFocus:true});});
  next.addEventListener('click',()=>{if(!next.hidden&&page?.nextOffset!=null)void load([...pages,page.nextOffset],{moveFocus:true});});
  refresh.addEventListener('click',()=>void load([...pages]));
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(!writable())return;
    const name=normalized();
    if(!aliasOk(name)){tell('Проверь псевдоним: от 3 до 24 символов, нужны буквы или цифры.');return;}
    if(name!==page.self.displayName)void writeAlias(name);
  });
  alias.addEventListener('input',draw);
  withdraw.addEventListener('click',()=>{
    if(!writable()||page.self.displayName===null||confirm.open||typeof confirm.showModal!=='function')return;
    confirmDraft={accountId:page.self.accountId,displayName:page.self.displayName,revision:desiredRevision};
    confirmTitle.textContent='Убрать «'+confirmDraft.displayName+'» из таблицы?';
    confirm.showModal();
  });
  confirm.addEventListener('cancel',event=>{event.preventDefault();closeConfirm(true);});
  byId('ranked-board-withdraw-cancel').addEventListener('click',()=>closeConfirm(true));
  byId('ranked-board-withdraw-accept').addEventListener('click',()=>{
    const draft=confirmDraft,shown=confirm.open;
    closeConfirm(true);
    if(!shown||!draft||!writable()||draft.revision!==desiredRevision||draft.accountId!==page.self.accountId||
      draft.displayName!==page.self.displayName)return;
    void writeAlias('');
  });

  function recheckIdentity(){
    desiredRevision++;
    closeConfirm();page=null;pages=[0];stale=true;draw();tell('');
    if(flight?.write){deferredRead=true;return;}
    if(flight){flight.controller.abort();flight=null;}
    if(visible())void load();
  }
  board.addEventListener('toggle',()=>{
    if(!visible()){closeConfirm();return;}
    if(deferredRead||!page||stale){
      if(!flight){deferredRead=false;void load();}
    }
  });
  window.addEventListener('message',event=>{
    const accountFrame=byId('shell-profile-frame');
    if(event.origin===location.origin&&event.source===accountFrame?.contentWindow&&event.data?.type==='snake-account-changed')
      recheckIdentity();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){closeConfirm();return;}
    if(visible()&&!flight){deferredRead=false;void load([...pages]);}
  });
  window.addEventListener('pageshow',event=>{if(event.persisted)recheckIdentity();});
  draw();
  if(visible())void load();
}

const board=byId('ranked-board');
if(board)mountRankedBoard(board);
