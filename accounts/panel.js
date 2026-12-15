const el=id=>document.getElementById(id);
const panelQuery=new URLSearchParams(location.search);
document.body.classList.toggle('embedded',panelQuery.has('embed'));
function profileEntryIntent(){
  const view=panelQuery.get('view');
  if(panelQuery.get('embed')!=='1'||!['matches','shop'].includes(view)||window.parent===window)return null;
  let parentDocument,frame;
  try{
    if(window.parent.location.origin!==location.origin)return null;
    parentDocument=window.parent.document;
    frame=window.frameElement;
  }catch{return null;}
  const childHasFocus=()=>Boolean(document.activeElement&&document.activeElement!==document.body&&
    document.activeElement!==document.documentElement);
  let interrupted=childHasFocus(),consumed=false;
  const childFocus=()=>{interrupted ||= childHasFocus();};
  const parentFocus=event=>{if(event.target!==frame)interrupted=true;};
  document.addEventListener('focusin',childFocus);
  parentDocument.addEventListener('focusin',parentFocus);
  window.addEventListener('pagehide',discard);
  function discard(){
    if(consumed)return;
    consumed=true;
    document.removeEventListener('focusin',childFocus);
    parentDocument.removeEventListener('focusin',parentFocus);
    window.removeEventListener('pagehide',discard);
  }
  return {
    discard,
    apply(){
      if(consumed)return;
      discard();
      if(interrupted||childHasFocus()||accountScope(user)===null)return;
      const statusTitle=el('match-status-title');
      const statusVisible=el('match-status-panel')?.hidden===false&&el('match-status-rows')?.children.length>0;
      const target=view==='shop'?el('shop-title'):
        statusVisible&&statusTitle?.getAttribute('tabindex')==='-1'?statusTitle:el('history-title');
      if(!target||target.closest?.('[hidden]'))return;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'start',behavior:'instant'});
    }
  };
}
const initialProfileEntry=profileEntryIntent();
let initialProfileReadPending=false;
const errors={
  invalid_credentials:'Неверное имя или пароль.',invalid_credentials_format:'Проверь формат имени и пароля.',
  username_unavailable:'Это имя уже занято.',try_later:'Слишком много попыток. Попробуй позже.',
  insufficient_coins:'Не хватает монет.',already_owned:'Предмет уже в инвентаре.',not_owned:'Предмета нет в инвентаре.',
  login_required:'Войди снова.', staging_access_required:'Доступ к закрытому тесту истёк. Введи код доступа, а не пароль аккаунта.', internal_error:'Ошибка сервера.',
  account_maintenance:'Изменения профиля временно недоступны. Попробуй позже.',
  purchase_preflight_unavailable:'Не удалось проверить аккаунт. Покупка не отправлена.',
  purchase_preflight_parked:'Покупка не отправлена. Если облик ещё нужен, подтверди покупку заново.',
  purchase_unknown_access:'Не удалось подтвердить покупку. После ввода кода проверь баланс и инвентарь.',
  equip_unknown_access:'Не удалось подтвердить смену облика. После ввода кода проверь выбранный облик.',
  purchase_result_account_changed:'Аккаунт сменился. Результат проверь в том аккаунте, где начал покупку.',
  purchase_unknown:'Покупка не подтверждена. Проверь баланс и инвентарь; если облик не появился, можешь повторить покупку.',
  purchase_account_changed:'Аккаунт сменился. Монеты не списаны. Выбери облик заново.',
  price_changed:'Цена изменилась. Монеты не списаны. Проверь новую цену и подтверди покупку заново.',
  equip_account_changed:'Аккаунт сменился. Проверь облик в нужном профиле.',
  equip_unknown:'Не удалось подтвердить смену облика. Проверь текущий облик и попробуй ещё раз.',
  revoke_unavailable:'Выход на всех устройствах здесь недоступен. Можно выйти на этом устройстве.',
  revoke_account_changed:'Аккаунт сменился. Выход на всех устройствах не выполнен.',
  revoke_not_sent:'Не удалось подготовить безопасный выход. Запрос не отправлен. Попробуй ещё раз.',
  revoke_unknown:'Не удалось подтвердить выход на всех устройствах. Проверь, остался ли аккаунт открыт на других устройствах.',
  origin_rejected:'Не удалось проверить источник запроса. Обнови страницу.',
  csrf_rejected:'Сеанс изменился. Если выход всё ещё нужен, подтверди его заново.',
  purchase_key_conflict:'Не удалось повторить покупку. Проверь инвентарь и попробуй снова.'
};
const matchDate=new Intl.DateTimeFormat('ru',{dateStyle:'short',timeStyle:'short'});
let user=null, inFlight=false, readVersion=0, refreshQueued=false, statusSignature='';
let catalog=[], catalogState='idle';
const purchaseStorageKey='snake-shop-pending-v2', maxPending=8;
const purchaseUuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
let confirmation=null, itemActions=new Map(), pendingOwner=null, pending=new Map(), loadedPending=false;
let paintedShop=null;
const accountScope=profile=>Number.isSafeInteger(profile?.id)&&profile.id>0?profile.id:null;
const panelIdentitySubscribers=new Set();
let panelIdentity=Object.freeze({accountId:null,epoch:0});
export const recoveryPanelIdentity=()=>panelIdentity;
export function observeRecoveryPanelIdentity(listener){
  panelIdentitySubscribers.add(listener);
  return ()=>panelIdentitySubscribers.delete(listener);
}
function publishPanelIdentity(freshLogin=false){
  const accountId=accountScope(user);
  if(!freshLogin&&panelIdentity.accountId===accountId)return;
  panelIdentity=Object.freeze({accountId,epoch:panelIdentity.epoch+1});
  for(const listener of panelIdentitySubscribers)listener();
}
// The normal profile never advertises this feature or probes for a CSRF token.
const revokeOptIn=document.documentElement?.hasAttribute('data-session-revocation-ui')===true;
let revokeAvailable=revokeOptIn, revokeOwner=null;
function closeRevocation(restore=true){
  const owner=revokeOwner;
  revokeOwner=null;
  const dialog=el('session-revoke-confirm');
  if(dialog.open)dialog.close();
  if(restore&&owner!==null&&owner===accountScope(user))el('session-revoke').focus();
}
async function revocationRead(endpoint,csrf){
  const options={cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(6000)};
  if(csrf!==undefined)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:'{}'});
  const response=await fetch('/api/account/'+endpoint,options);
  const data=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(response.status===404?'revoke_unavailable':data?.error);
  return data;
}
if(revokeOptIn){
  const dialog=el('session-revoke-confirm'), trigger=el('session-revoke');
  trigger.onclick=()=>{
    if(!revokeAvailable||inFlight||revokeOwner!==null||accountScope(user)===null)return;
    revokeOwner=accountScope(user);
    dialog.showModal();
    el('session-revoke-cancel').focus();
  };
  el('session-revoke-cancel').onclick=()=>closeRevocation();
  dialog.addEventListener('cancel',e=>{e.preventDefault();closeRevocation();});
  // Cancel this inner dialog before the embedded profile's outer Escape handler.
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.isComposing){e.preventDefault();if(!e.repeat)closeRevocation();}
  });
  el('session-revoke-accept').onclick=async()=>{
    const owner=revokeOwner;
    if(inFlight||owner===null)return;
    closeRevocation();
    trigger.disabled=true;
    try{
      await run(async()=>{
        let sent=false;
        try{
          const proof=(await revocationRead('session-csrf'))?.csrfToken;
          if(typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof))throw new Error('revoke_not_sent');
          // Check after receiving the session-bound proof. If cookies change
          // after this read, the backend rejects the previous session's proof.
          const current=await revocationRead('me');
          if(accountScope(current)!==owner){
            user=current;render();throw new Error('revoke_account_changed');
          }
          sent=true;
          if((await revocationRead('logout-all',proof))?.ok!==true)throw new Error('revoke_unknown');
          clearPending();user=null;info('Ты вышел из аккаунта на всех устройствах.');
        }catch(e){
          if(e.message==='revoke_unavailable'){revokeAvailable=false;render();throw e;}
          if(['login_required','revoke_account_changed','origin_rejected'].includes(e.message))throw e;
          if(e.message==='csrf_rejected'){refreshQueued=true;throw e;}
          if(sent){
            // A lost response might have cleared this cookie. Re-read state
            // once, but never claim that every device was signed out.
            try{user=await revocationRead('me');render();}
            catch(check){
              if(check.message==='login_required'){user=null;render();}
              else refreshQueued=true;
            }
          }
          throw new Error(sent?'revoke_unknown':'revoke_not_sent');
        }
      });
    }finally{
      trigger.disabled=false;
      if(!user)el('auth').querySelector('[name="username"]')?.focus();
      else if(!revokeAvailable)el('logout').focus();
      else trigger.focus();
    }
  };
}
function writePending(){
  try{
    if(pendingOwner!==null&&pending.size)sessionStorage.setItem(purchaseStorageKey,JSON.stringify({owner:pendingOwner,entries:[...pending].map(([item,{price,id}])=>[item,price,id])}));
    else sessionStorage.removeItem(purchaseStorageKey);
  }catch{} // Storage is optional; the current panel can still retry.
}
function syncPending(){
  const scope=accountScope(user);
  if(!loadedPending){
    loadedPending=true;
    try{
      sessionStorage.removeItem('snake-shop-pending-v1');
      const raw=sessionStorage.getItem(purchaseStorageKey);
      if(raw&&raw.length<=1400){
        const {owner,entries}=JSON.parse(raw);
        if(scope!==null&&owner===scope&&Array.isArray(entries)&&entries.length<=maxPending){
          pendingOwner=owner;
          for(const row of entries){
            if(Array.isArray(row)&&row.length===3&&typeof row[0]==='string'&&/^[a-z0-9_-]{1,32}$/.test(row[0])&&
              Number.isSafeInteger(row[1])&&row[1]>=0&&typeof row[2]==='string'&&purchaseUuid.test(row[2]))
              pending.set(row[0],{price:row[1],id:row[2]});
          }
        }
      }
    }catch{}
    writePending();
  }
  if(scope!==pendingOwner){
    pendingOwner=scope;pending.clear();writePending();
  }
  let changed=false;
  for(const itemId of user?.inventory??[])changed=pending.delete(itemId)||changed;
  if(changed)writePending();
}
function clearPending(){
  loadedPending=true;pendingOwner=null;pending.clear();writePending();
}
function pendingId(itemId,price){
  const prior=pending.get(itemId);
  if(prior?.price===price)return prior.id;
  const requestId=crypto.randomUUID();
  if(!prior&&pending.size>=maxPending)pending.delete(pending.keys().next().value);
  if(pendingOwner!==null){pending.set(itemId,{price,id:requestId});writePending();}
  return requestId;
}
function paintShopConfirmation(item=null){
  const preview=el('shop-confirm-preview'),balance=el('shop-confirm-balance');
  const color=/^#[0-9a-f]{6}$/i.test(item?.color??'')?item.color:null;
  if(preview){
    if(color)preview.style?.setProperty?.('--swatch',color);
    else preview.style?.removeProperty?.('--swatch');
    preview.hidden=!color;
  }
  if(balance){
    const left=Number.isSafeInteger(item?.price)&&item.price>=0&&Number.isSafeInteger(user?.balance)?
      user.balance-item.price:null;
    const copy=left!==null&&left>=0?'После покупки по этой цене: '+left+' '+shopCoinWord(left)+'.':'';
    if(balance.textContent!==copy)balance.textContent=copy;
    balance.hidden=!copy;
  }
}
function closeBuy(restore=true){
  const previous=confirmation;
  confirmation=null;
  const dialog=el('shop-confirm');
  if(dialog.open)dialog.close();
  paintShopConfirmation();
  if(restore!==false&&previous?.owner===accountScope(user))itemActions.get(previous.item.id)?.focus();
}
let purchaseContextRevision=0,purchasePageParked=false;
const canConfirmPurchase=()=>!purchasePageParked&&!document.hidden&&navigator.onLine!==false;
function retirePurchaseConfirmation(){
  purchaseContextRevision++;
  if(confirmation)closeBuy(false);
}
window.addEventListener('pagehide',()=>{purchasePageParked=true;retirePurchaseConfirmation();});
window.addEventListener('pageshow',()=>{purchasePageParked=false;});
window.addEventListener('offline',retirePurchaseConfirmation);
document.addEventListener('visibilitychange',()=>{if(document.hidden)retirePurchaseConfirmation();});
function openBuy(item){
  if(!canConfirmPurchase())return;
  const owner=accountScope(user);
  if(profileGateClosed||historyIdentityUnconfirmed)return;
  if(inFlight||confirmation||owner===null||user.inventory.includes(item.id)||user.balance<item.price)return;
  confirmation={owner,item};
  el('shop-confirm-copy').textContent='«'+item.name+'» · '+item.price+' игровых монет.';
  el('shop-accept').textContent='Купить за '+item.price;
  paintShopConfirmation(item);
  el('shop-confirm').showModal();
  el('shop-cancel').focus();
}
el('shop-cancel').onclick=closeBuy;
el('shop-confirm').addEventListener('cancel',event=>{event.preventDefault();closeBuy();});
el('shop-accept').onclick=()=>{
  const selected=confirmation;
  if(!selected||inFlight||!canConfirmPurchase())return;
  const revision=purchaseContextRevision;
  closeBuy();
  return run(async()=>{
    // The session may have changed in another tab while the confirmation was visible.
    let current;
    try{current=checkedProfileRead(await shopApi('me'));}
    catch(e){if(['login_required','staging_access_required'].includes(e.message))throw e;throw new Error('purchase_preflight_unavailable');}
    // The preflight GET is not a debit. If the screen has been parked
    // meanwhile, honor the old confirmation no further and require a new one.
    if(revision!==purchaseContextRevision||!canConfirmPurchase())throw new Error('purchase_preflight_parked');
    if(accountScope(current)!==selected.owner){
      user=current;render();throw new Error('purchase_account_changed');
    }
    user=current;
    syncPending();
    const {item}=selected;
    if(user.inventory.includes(item.id)){info('Облик уже в инвентаре.');return;}
    if(user.balance<item.price){render();throw new Error('insufficient_coins');}
    try {
      const updated=checkedProfileRead(await shopApi('buy',{
        itemId:item.id,requestId:pendingId(item.id,item.price),expectedAccount:selected.owner,expectedPrice:item.price
      }));
      if(accountScope(updated)!==selected.owner||!updated.inventory.includes(item.id))
        throw new Error('purchase_unknown');
      user=updated;
      if(updated.applied===true)lastShopPurchase={owner:selected.owner,id:item.id};
      info('Облик добавлен в инвентарь.');
      if(updated.applied===true&&updated.inventory?.includes(item.id)&&window.parent!==window){
        try{window.parent.postMessage({type:'snake-skin-purchased'},location.origin);}
        catch{/* Cosmetic audio cannot change the purchase outcome. */}
      }
    }catch(e){
      if(e.message==='purchase_account_changed'){
        clearPending();user=null;render();refreshQueued=true;throw e;
      }
      if(e.message==='price_changed'){
        if(pending.delete(item.id))writePending();
        const latest=await shopApi('catalog').then(r=>r.items,()=>null);
        // Never allow another confirmation at the rejected quote, even if the new catalog fails to load.
        catalog=Array.isArray(latest)?latest.filter(entry=>entry.id!==item.id||entry.price!==item.price):
          catalog.filter(entry=>entry.id!==item.id);
        render();
        if(!catalog.some(entry=>entry.id===item.id)){
          info(errors.price_changed+' Если облик исчез, заново открой профиль.');
          return;
        }
        throw e;
      }
      if(['insufficient_coins','already_owned','invalid_purchase','purchase_key_conflict'].includes(e.message)){
        if(pending.delete(item.id))writePending();
        refreshQueued=true;
        throw e;
      }
      if(['login_required','account_maintenance','staging_access_required'].includes(e.message))throw e;
      // The write may have committed; check the same account once and do
      // not retry the write or play the new-purchase sound on this path.
      let recovered;
      try{recovered=checkedProfileRead(await shopApi('me'));}
      catch(check){
        if(check.message==='login_required')throw check;
        if(check.message==='staging_access_required')throw new Error('purchase_unknown_access');
      }
      if(recovered){
        user=recovered;render();
        if(accountScope(user)!==selected.owner)throw new Error('purchase_result_account_changed');
        if(user.inventory.includes(item.id)){info('Облик уже в инвентаре.');return;}
      }
      throw new Error('purchase_unknown');
    }
  });
};
function shopApi(endpoint,data){
  return api(endpoint,data,{signal:AbortSignal.timeout(6000),redirect:'error',cache:'no-store'});
}
async function api(endpoint,data,options={}) {
  const response=await fetch('/api/account/'+endpoint,data===undefined?options:
    {...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const body=await response.json();
  if(!response.ok) throw new Error(body.error==='staging_access_required'&&response.status!==401?'internal_error':body.error);
  return body;
}
const catalogStatus=el('shop-catalog-status'),catalogRetry=el('shop-catalog-retry');
function paintCatalogState(){
  const status=catalogState==='failed'?'Не удалось загрузить облики.':
    catalogState==='ready'?(catalog.length?'':'Пока нет доступных обликов.'):'Загружаю облики…';
  if(catalogStatus){
    if(catalogStatus.textContent!==status)catalogStatus.textContent=status;
    catalogStatus.hidden=!status;
  }
  if(catalogRetry){
    catalogRetry.hidden=catalogState!=='failed'&&catalogState!=='retrying';
    catalogRetry.ariaDisabled=String(catalogState==='retrying');
  }
}
async function loadCatalog(){
  if(!['idle','failed'].includes(catalogState))return;
  catalogState=catalogState==='failed'?'retrying':'loading';
  paintCatalogState();
  let items;
  try{
    items=(await shopApi('catalog'))?.items;
    if(!Array.isArray(items))throw new Error('catalog_unavailable');
  }catch{
    catalogState='failed';paintCatalogState();return;
  }
  const restoreFocus=Boolean(catalogRetry)&&document.activeElement===catalogRetry&&Boolean(user);
  catalog=items;catalogState='ready';
  paintCatalogState();
  if(user)render();
  if(restoreFocus)el('shop-title').focus();
}
if(catalogRetry)catalogRetry.onclick=()=>loadCatalog();
function info(value){el('status').textContent=value}
let lastShellProfileSignature,lastShellProfileEpoch;
function notifyAccountChange(){
  if(window.parent===window)return;
  // Send only an invalidation hint. Account, balance and cosmetic data
  // must still come from the parent's scope-checked account read.
  const {epoch}=panelIdentity;
  const signature=JSON.stringify(user?[epoch,accountScope(user),user.name,user.balance,user.equipped]:[epoch]);
  if(signature===lastShellProfileSignature)return;
  const scopeChanged=lastShellProfileEpoch!==undefined&&lastShellProfileEpoch!==epoch;
  lastShellProfileSignature=signature;lastShellProfileEpoch=epoch;
  window.parent.postMessage({type:'snake-account-changed',...(scopeChanged?{scopeChanged:true}:{})},location.origin);
}
function paintMatchStatus(rows){
  const labels=[];
  for(const entry of rows){
    if(!Number.isFinite(entry.startedAt))continue;
    let message;
    if(entry.state==='aborted')message=entry.reason==='server_restart'
      ?'Сервер перезапустился. Матч прерван, награды нет.'
      :'Матч отменён. Награды нет.';
    if(entry.state==='final')message=entry.payoutBlocked===true
      ?'Итог сохранён. Награда на проверке, монеты пока не начислены.'
      :entry.payoutDelayed===true
      ?'Итог сохранён. Начисление задерживается, сервер повторит попытку.'
      :'Итог сохранён. Награда обрабатывается.';
    if(!message)continue;
    const arena=entry.arena==='ice'?'Лёд':'Ночной биом';
    const result=entry.state==='final'&&Number.isInteger(entry.rank)&&Number.isInteger(entry.players)&&Number.isInteger(entry.score)
      ?'Место '+entry.rank+' из '+entry.players+' · Еда: '+entry.score+' · ':'';
    labels.push(matchDate.format(entry.startedAt)+' · '+arena+' · '+result+message);
  }
  const signature=JSON.stringify(labels);
  if(signature===statusSignature)return;
  statusSignature=signature;
  const statusList=el('match-status-rows'),statusPanel=el('match-status-panel');
  if(!statusList||!statusPanel)return;
  statusList.replaceChildren();
  statusPanel.hidden=!labels.length;
  for(const label of labels){const row=document.createElement('li');row.textContent=label;statusList.append(row);}
}
// Keep section navigation inside the profile, without creating browser
// history entries for the game or for its embedded profile frame.
el('profile-links').addEventListener('click',event=>{
  if(event.defaultPrevented||event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  const href=event.target?.closest?.('a')?.getAttribute('href');
  if(!['#history-title','#shop-title','#account-settings-title'].includes(href)||!user)return;
  event.preventDefault();
  const heading=el(href.slice(1));
  heading.focus({preventScroll:true});
  heading.scrollIntoView({block:'start',behavior:'instant'});
});
const historyAction=el('history-more'), historyStatus=el('history-status'), historyList=el('matches');
const historyTitle=el('history-title');
const historyRefreshAction=el('history-refresh'),historyNewStatus=el('history-new-status');
const historyArenaAction=el('history-arena'),historyFilterRetry=el('history-filter-retry');
const historyArenaLabel=Object.freeze({night:'Ночной биом',ice:'Лёд'});
let historyExpanded=false, historyNext=null, historyRequest=null, historyRestart=false, historyPreviewAtOpen=null;
let requestedHistoryArena=null,historyIdentityUnconfirmed=false;
let historyArena='all',recentHistoryPainted=null,failedHistoryArena=null;
const recentHistory=()=>user?.recentMatches??[];
function recentHistoryKey(arena=historyArena){
  const rows=recentHistory();
  if(!Array.isArray(rows)||rows.some(entry=>!entry||typeof entry!=='object'))return null;
  return JSON.stringify(rows.filter(e=>arena==='all'||e.arena===arena).map(e=>[Number(e.time),e.arena,e.rank,e.players,e.score,e.coins,e.reason]));
}
function historyChanged(){
  if(accountScope(user)===null||!historyExpanded||historyPreviewAtOpen===null)return false;
  const recent=recentHistoryKey();
  return recent!==null&&historyPreviewAtOpen!==recent;
}
function matchRow(entry){
  const row=document.createElement('li');
  const arena=entry.arena==='ice'?'Лёд':'Ночной биом';
  const result=entry.rank===null?'Место не сохранено':'Место '+entry.rank+' из '+entry.players+' · Еда: '+entry.score;
  const reward=entry.coins>0?'+'+entry.coins+' монет':
    entry.reason==='daily_cap'?'Дневной лимит наград исчерпан':'Без монет';
  row.textContent=matchDate.format(entry.time)+' · '+arena+' · '+result+' · '+reward;
  return row;
}
function paintHistoryTitle(){
  const title=historyExpanded?'История матчей':'Последние матчи';
  if(historyTitle&&historyTitle.textContent!==title)historyTitle.textContent=title;
}
function paintHistoryAction(){
  if(historyArenaAction)historyArenaAction.disabled=historyIdentityUnconfirmed;
  historyAction.hidden=historyIdentityUnconfirmed||accountScope(user)===null||
    (historyExpanded?!historyRestart&&historyNext===null:recentHistory().length<20);
  historyAction.textContent=!historyExpanded?'Открыть всю историю':historyRestart?'Открыть историю заново':'Показать ещё';
  historyAction.setAttribute?.('aria-disabled',String(historyRequest!==null));
  if(historyFilterRetry){
    const show=accountScope(user)!==null&&failedHistoryArena!==null;
    historyFilterRetry.hidden=!show;
    const label=failedHistoryArena==='all'?'Все арены':historyArenaLabel[failedHistoryArena];
    historyFilterRetry.textContent=show?'Повторить: '+label:'Повторить выбор арены';
    historyFilterRetry.setAttribute?.('aria-disabled',String(historyRequest!==null));
  }
  // Older compatible HTML can still use the original pagination controls.
  if(historyRefreshAction&&historyNewStatus){
    const changed=historyChanged();
    const notice=changed?'В последних матчах есть изменения. Обновление откроет первую страницу.':'';
    if(historyNewStatus.textContent!==notice)historyNewStatus.textContent=notice;
    historyRefreshAction.hidden=!changed;
    historyRefreshAction.setAttribute?.('aria-disabled',String(historyRequest!==null));
  }
}
function paintHistoryEmpty(empty){
  const node=el('history-empty'),text=historyArena==='all'?'Здесь появятся итоги матчей на время.':
    'На арене «'+historyArenaLabel[historyArena]+'» пока нет сохранённых матчей.';
  if(node.textContent!==text)node.textContent=text;
  node.hidden=!empty;
}
function paintRecentHistory(){
  paintHistoryTitle();
  if(historyIdentityUnconfirmed){
    paintHistoryEmpty(false);paintHistoryAction();return;
  }
  // After explicit expansion keep a coherent cursor-backed view. Periodic
  // profile refresh can update the wallet/newest preview, not this page chain.
  if(!historyExpanded){
    const rows=user?recentHistory():[],key=recentHistoryKey();
    if(key===null||key!==recentHistoryPainted){
      historyList.replaceChildren();
      for(const entry of rows)historyList.append(matchRow(entry));
      recentHistoryPainted=key;
    }
    paintHistoryEmpty(rows.length===0);
  }
  paintHistoryAction();
}
observeRecoveryPanelIdentity(()=>{
  historyRequest?.abort();
  historyRequest=null;requestedHistoryArena=null;historyExpanded=false;historyNext=null;historyRestart=false;historyPreviewAtOpen=null;
  historyArena='all';recentHistoryPainted=null;failedHistoryArena=null;historyIdentityUnconfirmed=false;
  if(historyArenaAction)historyArenaAction.value='all';
  historyStatus.textContent='';
  historyList.replaceChildren();
});
function validHistoryRow(entry){
  const whole=value=>Number.isSafeInteger(value)&&value>=0;
  if(!entry||!Object.prototype.hasOwnProperty.call(historyArenaLabel,entry.arena)||!whole(entry.players)||!whole(entry.coins))return false;
  const time=typeof entry.time==='string'&&/^\d+$/.test(entry.time)?Number(entry.time):entry.time;
  if(!whole(time)||time>8640000000000000)return false;
  // Legacy payouts can name an account but omit the participant place.
  if(entry.rank===null)return entry.score===null||whole(entry.score);
  return whole(entry.rank)&&entry.rank>=1&&entry.rank<=entry.players&&whole(entry.score);
}
function readHistoryPage(body){
  const cursor=body?.nextCursor, rows=body?.matches;
  if(!Array.isArray(rows)||rows.length>20||
    (cursor!==null&&(typeof cursor!=='string'||!cursor||cursor.length>1024||rows.length===0))||
    !rows.every(validHistoryRow))
    throw new Error('history_bad_response');
  return {cursor,rows};
}
function privateProfileSections(){return ['profile','shop','history','account-settings'].map(el);}
function parkUnconfirmedProfile(){
  // Retire the display without changing user or the purchase retry keys.
  // Only a verified profile read may settle the identity transition.
  if(confirmation)closeBuy(false);
  if(revokeOwner!==null)closeRevocation(false);
  el('auth').hidden=true;
  for(const section of privateProfileSections())section.hidden=true;
}
function retireHistoryForIdentity(){
  const focused=document.activeElement,within=privateProfileSections().some(section=>section.contains?.(focused));
  historyIdentityUnconfirmed=true;historyExpanded=false;historyNext=null;historyRestart=false;historyPreviewAtOpen=null;
  historyArena='all';recentHistoryPainted=null;failedHistoryArena=null;
  if(historyArenaAction)historyArenaAction.value='all';
  historyList.replaceChildren();
  historyStatus.textContent='История скрыта, пока не подтверждён аккаунт.';
  paintRecentHistory();parkUnconfirmedProfile();
  paintProfileReadStatus('Проверяю аккаунт. Данные профиля пока скрыты.');
  const notice=el('profile-read-status');
  if(within&&!document.hidden&&notice){
    notice.tabIndex=-1;notice.focus({preventScroll:true});
  }
}
function confirmHistoryIdentity(){
  if(!historyIdentityUnconfirmed)return;
  historyIdentityUnconfirmed=false;historyStatus.textContent='';
}
async function loadHistory(reopen=false,arenaOverride,filterRetry=false){
  const identity=panelIdentity,changing=arenaOverride!==undefined,arena=changing?arenaOverride:historyArena;
  if(historyIdentityUnconfirmed||identity.accountId===null||(changing?arena!=='all'&&!Object.prototype.hasOwnProperty.call(historyArenaLabel,arena):
      historyRequest||(reopen?!historyChanged():historyAction.hidden)))return;
  if(changing){
    historyRequest?.abort();historyRequest=null;requestedHistoryArena=null;
    if(!filterRetry)failedHistoryArena=null;
    if(arena===historyArena){historyStatus.textContent='';paintHistoryAction();return;}
  }
  const before=changing||reopen||historyRestart?null:historyNext;
  const previewAtRequest=before===null?recentHistoryKey(arena):null;
  const controller=new AbortController();
  const same=()=>historyRequest===controller&&panelIdentity===identity&&!controller.signal.aborted;
  const timer=setTimeout(()=>controller.abort(),10000);
  historyRequest=controller;requestedHistoryArena=changing?arena:null;
  paintHistoryAction();historyStatus.textContent='Загружаю матчи…';
  try{
    const params=[];
    if(arena!=='all')params.push('arena='+arena);
    if(before!==null)params.push('before='+encodeURIComponent(before));
    const response=await fetch('/api/account/history'+(params.length?'?'+params.join('&'):''),{
      cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal
    });
    if(!same())return;
    const owner=response.ok?response.headers.get('X-Snake-Account-Id'):null;
    if(response.status===401||(response.ok&&owner!==String(identity.accountId))){
      failedHistoryArena=null;
      if(response.status===401||/^[1-9]\d*$/.test(owner??''))retireHistoryForIdentity();
      else historyStatus.textContent='Не удалось подтвердить аккаунт. Обновляю профиль.';
      void refresh();
      return;
    }
    if(response.status===400&&before!==null){
      historyRestart=true;
      historyStatus.textContent='Эту страницу больше не открыть. Начни с первой страницы.';
      return;
    }
    if(!response.ok)throw new Error('history_unavailable');
    const page=readHistoryPage(await response.json());
    if(!same())return;
    if(page.cursor!==null&&page.cursor===before)throw new Error('history_repeated_cursor');
    if(arena!=='all'&&page.rows.some(row=>row.arena!==arena))throw new Error('history_wrong_arena');
    const rows=page.rows.map(matchRow);
    if(before===null){
      historyList.replaceChildren(...rows);
      historyPreviewAtOpen=previewAtRequest;
    }else for(const row of rows)historyList.append(row);
    historyArena=arena;historyExpanded=true;historyNext=page.cursor;historyRestart=false;
    if(changing){
      failedHistoryArena=null;
      if(historyFilterRetry&&document.activeElement===historyFilterRetry)historyArenaAction?.focus();
    }
    paintHistoryTitle();
    paintHistoryEmpty(historyList.children.length===0);
    historyStatus.textContent=changing?(rows.length?'Загружено матчей: '+rows.length+'.':''):
      historyNext===null?'Больше матчей нет.':
      before===null?'История открыта.':'Загружено матчей: '+rows.length+'.';
    if((reopen&&document.activeElement===historyRefreshAction)||
        (document.activeElement===historyAction&&(before!==null||historyNext===null))){
      const target=before!==null&&rows.length?rows[0]:el('history-title');
      target.tabIndex=-1;
      target.focus();
    }
  }catch{
    if(historyRequest===controller&&panelIdentity===identity){
      if(changing)failedHistoryArena=arena;
      historyStatus.textContent=changing&&historyFilterRetry?
        'Не удалось изменить арену. Показана последняя загруженная история.':
        'Не удалось загрузить матчи. Попробуй ещё раз.';
    }
  }finally{
    clearTimeout(timer);
    if(historyRequest===controller){
      historyRequest=null;requestedHistoryArena=null;
      if(changing&&historyArenaAction)historyArenaAction.value=historyArena;
      paintHistoryAction();
    }
  }
}
function retireHistoryRead(){
  if(!historyRequest)return;
  // Don't append or refocus from a read that was still open when the
  // player left the page. Preserve the last confirmed filter and cursor.
  const retired=historyRequest,arena=requestedHistoryArena;
  historyRequest=null;requestedHistoryArena=null;
  retired.abort();
  if(arena!==null){
    failedHistoryArena=arena;
    if(historyArenaAction)historyArenaAction.value=historyArena;
  }
  historyStatus.textContent=arena!==null&&historyFilterRetry?
    'Загрузка прервалась. Можно повторить выбор арены.':
    'Загрузка прервалась. Можно загрузить матчи ещё раз.';
  paintHistoryAction();
}
historyAction.onclick=()=>loadHistory();
if(historyArenaAction)historyArenaAction.onchange=()=>loadHistory(false,historyArenaAction.value);
if(historyFilterRetry)historyFilterRetry.onclick=()=>{
  if(historyRequest||failedHistoryArena===null)return;
  return loadHistory(false,failedHistoryArena,true);
};
if(historyRefreshAction)historyRefreshAction.onclick=()=>loadHistory(true);
function paintEarningGuides(user){
  const hint=el('shop-earning-guide'), rules=user?.earningRules;
  const demo=el('profile-earning-demo'), release=el('profile-earning-public');
  const valid=rules?.mode==='timed'&&Number.isSafeInteger(rules.maxPerMatch)&&rules.maxPerMatch>=1&&
    Number.isSafeInteger(rules.maxPerUtcDay)&&rules.maxPerUtcDay>=rules.maxPerMatch;
  if(demo&&release){
    const summary=valid?'До '+rules.maxPerMatch+' монет за зачётный матч «На время» и до '+
      rules.maxPerUtcDay+' в день по UTC. Войди в аккаунт до входа в комнату.':'';
    if(release.textContent!==summary)release.textContent=summary;
    demo.hidden=valid;release.hidden=!valid;
  }
  if(!hint)return;
  if(!valid){
    hint.hidden=true;hint.textContent='';return;
  }
  let text='Как заработать монеты: в меню выбери «На время» и нажми «Создать комнату». Можно играть одному. '+
    'До '+rules.maxPerMatch+' монет за зачётный раунд и до '+rules.maxPerUtcDay+
    ' за день по UTC. Быстрые матчи и тренировка наград не дают.';
  const cheapest=catalog.filter(i=>i&&Number.isSafeInteger(i.price)&&i.price>0)
    .reduce((first,item)=>!first||item.price<first.price?item:first,null);
  if(!user.inventory?.length&&cheapest&&Number.isSafeInteger(user.balance)&&user.balance<cheapest.price){
    text+=' Первый платный облик стоит '+cheapest.price+'.';
    if(cheapest.price>rules.maxPerUtcDay)text+=' На него нужно копить больше одного дня.';
  }
  hint.hidden=false;
  if(hint.textContent!==text)hint.textContent=text;
}
function render() {
  if(profileGateClosed||(historyIdentityUnconfirmed&&user)){parkUnconfirmedProfile();return;}
  if(user)setAuthPasswordVisible(false);
  syncPending();
  publishPanelIdentity();
  if(revokeOptIn){
    el('session-revoke').hidden=!revokeAvailable||accountScope(user)===null;
    if(revokeOwner!==null&&revokeOwner!==accountScope(user)){
      closeRevocation(false);info(errors.revoke_account_changed);
    }
  }
  if(confirmation&&(confirmation.owner!==accountScope(user)||user.inventory.includes(confirmation.item.id)||
    user.balance<confirmation.item.price))closeBuy();
  else if(confirmation)paintShopConfirmation(confirmation.item);
  const focused=document.activeElement,focusedRow=focused?.dataset?.shopRow;
  const focusedItem=focusedRow??focused?.dataset?.itemId;
  const auth=el('auth'), privateSections=privateProfileSections();
  // Only move focus when the current control is disappearing. An ambient
  // profile refresh must not steal it from a still-available control.
  const entering=Boolean(user)&&!auth.hidden&&auth.contains?.(focused);
  const leaving=!user&&auth.hidden&&privateSections.some(section=>section.contains?.(focused));
  auth.hidden=Boolean(user);
  for(const section of privateSections)section.hidden=!user;
  paintRecentHistory();
  paintMatchStatus(user?.pendingMatches??[]);
  paintEarningGuides(user);
  paintPurchasedShortcut();
  if(!user){
    if(paintedShop!==null){paintedShop=null;itemActions.clear();el('items').replaceChildren();}
    if(leaving)auth.querySelector('[name="username"]')?.focus();
    notifyAccountChange();return;
  }
  const setText=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
  setText(el('nick'),user.name);
  setText(el('balance'),'Игровые монеты: '+user.balance);
  setText(el('equipped'),'Текущий облик: '+(user.equipped?catalog.find(i=>i.id===user.equipped)?.name||'Выбранный облик':'Обычный'));
  const reset=el('reset'),resetLosesFocus=focused===reset&&!user.equipped;
  if(reset.disabled===Boolean(user.equipped))reset.disabled=!user.equipped;
  // Rows represent displayed values and actions, not the identity of a
  // fresh JSON response. Keeping their nodes also preserves keyboard focus.
  const items=visibleShopItems(catalog,user.inventory,user.balance,shopView);
  if(shopFilter)shopFilter.hidden=catalogState!=='ready'||!catalog.length;
  if(shopViewNote){
    const text=catalogState!=='ready'||!catalog.length||shopView==='all'?'':items.length?
      'Обликов: '+items.length+'.':shopView==='owned'?'У тебя пока нет купленных обликов.':'Пока нет доступных для покупки обликов.';
    setText(shopViewNote,text);shopViewNote.hidden=!text;
  }
  const visible=items.map(item=>{
    const owned=user.inventory.includes(item.id);
    return {item,owned,shortfall:owned?0:shopCoinsMissing(item.price,user.balance)};
  });
  const key=JSON.stringify([accountScope(user),user.equipped??null,shopView,visible.map(({item,owned,shortfall})=>[
    item.id,item.name,item.price,item.color,owned,shortfall
  ])]);
  const shopChanged=key!==paintedShop;
  let shopFocusTarget;
  if(shopChanged){
   const list=el('items');
   list.replaceChildren();itemActions.clear();
   for(const {item,owned,shortfall} of visible){
    const row=document.createElement('li'), name=document.createElement('span'), action=document.createElement('button');
    name.textContent=item.name;
    action.textContent=user.equipped===item.id?'Выбран':owned?'Выбрать':'Купить · '+item.price;
    action.disabled=user.equipped===item.id || (!owned && user.balance<item.price);
    action.dataset.itemId=item.id;
    row.dataset.shopRow=item.id;row.tabIndex=-1;
    if(focusedItem===item.id)shopFocusTarget=action.disabled||focusedRow?row:action;
    itemActions.set(item.id,action);
    action.onclick=owned?()=>selectSkin(item.id):()=>openBuy(item);
    const label=document.createElement('span'),previews=document.createElement('span');
    label.className='skin-label';previews.className='skin-previews';
    if(/^#[0-9a-f]{6}$/i.test(item.color??''))previews.style.setProperty('--swatch',item.color);
    for(const [arena,caption] of [['night','Ночь'],['ice','Лёд']]){
      const preview=document.createElement('span');
      preview.className='skin-preview';preview.dataset.arena=arena;preview.textContent=caption;
      previews.append(preview);
    }
    label.append(name,previews);
    if(shortfall){
      const need=document.createElement('small');need.className='skin-shortfall';
      need.textContent='До покупки: '+shortfall+' '+shopCoinWord(shortfall);
      label.append(need);
    }
    row.append(label,action);
    list.append(row);
   }
   paintedShop=key;
  }
  if(entering)el('nick').focus();
  else if(resetLosesFocus)el('equipped').focus();
  // A native disabled action cannot hold focus. Use its card without
  // inserting an extra stop into the normal keyboard Tab order.
  else if(focusedItem&&shopChanged)(shopFocusTarget??(shopFilter&&!shopFilter.hidden?shopViewControl:null)??el('shop-title')).focus();
  notifyAccountChange();
}
const shopFilter=el('shop-filter'),shopViewControl=el('shop-view'),shopViewNote=el('shop-view-note');
const shopLastPurchase=el('shop-last-purchase');
let shopView='all',lastShopPurchase=null;
function currentShopPurchase(){
  if(!lastShopPurchase||lastShopPurchase.owner!==accountScope(user)||!user.inventory.includes(lastShopPurchase.id))return null;
  return catalog.find(item=>item.id===lastShopPurchase.id)??null;
}
function paintPurchasedShortcut(){
  if(!shopLastPurchase)return;
  const item=currentShopPurchase();
  shopLastPurchase.hidden=!item;
  const label=item?'Открыть покупку: '+item.name:'Открыть покупку';
  if(shopLastPurchase.textContent!==label)shopLastPurchase.textContent=label;
}
if(shopLastPurchase)shopLastPurchase.onclick=()=>{
  const item=currentShopPurchase();
  if(!item||profileGateClosed||inFlight)return;
  // A just-acquired skin disappears from “Можно купить”. This navigates
  // to it without equipping it or performing any account mutation.
  shopView='owned';
  if(shopViewControl)shopViewControl.value='owned';
  render();
  const action=itemActions.get(item.id);
  if(action?.disabled)action.parentElement?.focus();else action?.focus();
};
function visibleShopItems(items,inventory,balance,view){
  if(view==='owned')return items.filter(item=>inventory.includes(item.id));
  if(view==='affordable')return items.filter(item=>!inventory.includes(item.id)&&item.price<=balance);
  return items;
}
function shopCoinsMissing(price,balance){
  return Number.isSafeInteger(price)&&price>=0&&Number.isSafeInteger(balance)&&balance>=0?
    Math.max(0,price-balance):0;
}
function shopCoinWord(n){
  const pair=n%100,digit=n%10;
  if(pair>=11&&pair<=14)return 'монет';
  return digit===1?'монета':digit>=2&&digit<=4?'монеты':'монет';
}
observeRecoveryPanelIdentity(()=>{
  shopView='all';lastShopPurchase=null;
  if(shopViewControl)shopViewControl.value='all';
});
shopViewControl?.addEventListener('change',()=>{
  if(!user||catalogState!=='ready'||profileGateClosed)return;
  shopView=['owned','affordable'].includes(shopViewControl.value)?shopViewControl.value:'all';
  render();
});
async function run(fn){
  if(inFlight||historyIdentityUnconfirmed)return;
  if(profileGateClosed)return;
  inFlight=true;readVersion++;info('');
  let success=false;
  try {await fn();success=true} catch(e){
    if(e.message==='login_required'){user=null;render()}
    if(['staging_access_required','purchase_unknown_access','equip_unknown_access'].includes(e.message))
      paintProfileReadStatus(errors.staging_access_required,true);
    info(errors[e.message] || 'Не получилось выполнить запрос.');
  }
  finally {
    inFlight=false;if(success){render();if(!user)paintProfileReadStatus();}
    if(refreshQueued){refreshQueued=false;void refresh();}
  }
}
const authPassword=el('auth-password'),authPasswordToggle=el('auth-password-toggle');
function setAuthPasswordVisible(show){
  if(!authPassword||!authPasswordToggle)return;
  const type=show?'text':'password',label=show?'Скрыть пароль':'Показать пароль';
  if(authPassword.type!==type)authPassword.type=type;
  if(authPasswordToggle.textContent!==label)authPasswordToggle.textContent=label;
}
if(authPassword&&authPasswordToggle){
  authPasswordToggle.hidden=false;
  authPasswordToggle.addEventListener('click',event=>{
    if(event.isTrusted===true&&!document.hidden&&!inFlight&&!el('auth').hidden)
      setAuthPasswordVisible(authPassword.type==='password');
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)setAuthPasswordVisible(false);});
  window.addEventListener('pagehide',()=>setAuthPasswordVisible(false));
}
const authOfflineMessage='Нет связи. Имя и пароль остались в форме. Подключись и отправь её снова.';
el('auth').querySelector('form').addEventListener('submit',e=>{
  e.preventDefault();
  setAuthPasswordVisible(false);
  if(navigator.onLine===false){info(authOfflineMessage);return;}
  const values=Object.fromEntries(new FormData(e.target).entries());
  const creating=e.submitter?.value==='register';
  run(async()=>{user=await api(creating?'register':'login',values);publishPanelIdentity(true);clearPending();e.target.reset();info(creating?'Аккаунт создан. Ты вошёл.':'Вход выполнен.')});
});
el('logout').onclick=()=>run(async()=>{await api('logout',{});clearPending();user=null;info('Ты вышел из аккаунта.')});
function selectSkin(itemId){
  const owner=accountScope(user);
  if(owner===null)return;
  return run(async()=>{
    let current;
    try {
      const confirmed=checkedProfileRead(await shopApi('equip',{itemId}));
      if(accountScope(confirmed)===owner&&confirmed.equipped!==itemId)throw new Error('equip_unknown');
      current=confirmed;
    } catch(e) {
      if(['login_required','not_owned','origin_rejected','account_maintenance','staging_access_required'].includes(e.message))throw e;
      // The write may have finished even though the body did not. Read the
      // account once; never send a second equip/reset on this path.
      try{current=checkedProfileRead(await shopApi('me'));}
      catch(check){
        if(check.message==='login_required')throw check;
        if(check.message==='staging_access_required')throw new Error('equip_unknown_access');
      }
    }
    const currentOwner=accountScope(current);
    if(currentOwner===null)throw new Error('equip_unknown');
    user=current;
    if(currentOwner!==owner){render();throw new Error('equip_account_changed');}
    if(user.equipped!==itemId){render();throw new Error('equip_unknown');}
    info(itemId===null?'Обычный облик выбран.':'Облик выбран.');
  });
}
el('reset').onclick=()=>selectSkin(null);
const profileReadRetry=el('profile-read-retry'),profileAccessLink=el('profile-access-link');
let manualProfileReadPending=false,profileGateClosed=false;
function paintProfileReadStatus(message='',gateExpired=false){
  const status=el('profile-read-status');
  if(!status||profileGateClosed&&message&&!gateExpired)return;
  const focused=document.activeElement,wasClosed=profileGateClosed,visible=document.visibilityState==='visible';
  const moveToGate=gateExpired&&!wasClosed&&visible&&
    (el('auth').contains?.(focused)||privateProfileSections().some(section=>section.contains?.(focused)));
  profileGateClosed=gateExpired;
  const moveFocus=!message&&visible&&
    ((!status.hidden&&focused===status)||
     (profileReadRetry&&!profileReadRetry.hidden&&focused===profileReadRetry)||
     (profileAccessLink&&!profileAccessLink.hidden&&focused===profileAccessLink));
  status.hidden=!message;
  if(profileReadRetry)profileReadRetry.hidden=!message||gateExpired;
  if(profileAccessLink)profileAccessLink.hidden=!gateExpired;
  if(gateExpired){
    if(!wasClosed)retireHistoryRead();
    parkUnconfirmedProfile();
    if(moveToGate)profileAccessLink?.focus({preventScroll:true});
  }
  if(status.textContent!==message)status.textContent=message;
  if(moveFocus)(user?el('nick'):el('auth').querySelector('[name="username"]'))?.focus({preventScroll:true});
}
function checkedProfileRead(current){
  if(accountScope(current)===null||typeof current.name!=='string'||!current.name.trim()||
     !Number.isSafeInteger(current.balance)||current.balance<0||
     !Array.isArray(current.inventory)||current.inventory.some(item=>typeof item!=='string')||
     (current.pendingMatches!=null&&(!Array.isArray(current.pendingMatches)||
       current.pendingMatches.some(entry=>!entry||typeof entry!=='object'))))
    throw new Error('profile_unconfirmed');
  // Apply the same date/row shape accepted by the paged history renderer.
  readHistoryPage({nextCursor:null,matches:current.recentMatches??[]});
  return current;
}
async function refresh({entryIntent=null,ambient=false}={}){
  // Opening the iframe can itself generate visibility/focus events. Let the
  // explicit initial read settle rather than superseding its one-shot intent.
  if(ambient&&(initialProfileReadPending||manualProfileReadPending))return;
  if(inFlight){refreshQueued=true;return;}
  if(entryIntent)initialProfileReadPending=true;
  const version=++readVersion;
  try {
    const current=await shopApi('me');
    if(version!==readVersion)return;
    const verified=checkedProfileRead(current);
    confirmHistoryIdentity();profileGateClosed=false;
    user=verified;render();paintProfileReadStatus();entryIntent?.apply();
  } catch(e) {
    if(version!==readVersion)return;
    // Do not replace the identity, wallet, shop or history on a failed read.
    if(e.message==='login_required'){
      const expired=historyIdentityUnconfirmed;
      confirmHistoryIdentity();profileGateClosed=false;user=null;render();paintProfileReadStatus();
      if(expired)info('Сеанс закончился. Войди снова, чтобы открыть профиль.');
    }
    else if(e.message==='staging_access_required')paintProfileReadStatus(errors.staging_access_required,true);
    else paintProfileReadStatus(historyIdentityUnconfirmed?'Аккаунт пока не подтверждён. Данные профиля скрыты.':
      user?'Не удалось обновить профиль. Показаны последние подтверждённые данные.':
      'Не удалось загрузить профиль. Можно повторить запрос.');
  } finally {
    if(entryIntent){entryIntent.discard();initialProfileReadPending=false;}
  }
}
async function retryProfileRead(){
  if(!profileReadRetry||profileReadRetry.hidden||manualProfileReadPending||inFlight)return;
  manualProfileReadPending=true;
  profileReadRetry.setAttribute('aria-disabled','true');
  try{await refresh();}
  finally{
    profileReadRetry.removeAttribute('aria-disabled');
    manualProfileReadPending=false;
  }
}
if(profileReadRetry)profileReadRetry.onclick=retryProfileRead;
// A failed first read leaves no user for the regular refresh timer. A
// reconnect can recover that read without reloading or retrying any action.
window.addEventListener('online',()=>{
  if(document.visibilityState!=='visible'||profileGateClosed)return;
  if(el('status').textContent===authOfflineMessage)
    info('Связь восстановлена. Войти или создать аккаунт можно вручную.');
  void retryProfileRead();
  if(catalogState==='failed')void loadCatalog();
});
window.addEventListener('pagehide',retireHistoryRead);
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible')void refresh({ambient:true});
  else if(document.visibilityState==='hidden')retireHistoryRead();
});
window.addEventListener('pageshow',e=>{if(e.persisted)void refresh({ambient:true});});
window.addEventListener('focus',()=>{
  if(document.visibilityState==='visible')void refresh({ambient:true});
});
// A game and the profile can both stay visible in separate windows.
setInterval(()=>{
  if(user&&!profileGateClosed&&!inFlight&&document.visibilityState==='visible')void refresh({ambient:true});
},5000);
const catalogReady=loadCatalog();
await refresh({entryIntent:initialProfileEntry});
if(document.documentElement?.getAttribute?.('data-local-account-export')===''){
  const {bindLocalAccountExport}=await import('/account-export-ui.mjs');
  bindLocalAccountExport({panelIdentity:recoveryPanelIdentity,observeIdentity:observeRecoveryPanelIdentity});
}
await catalogReady;
