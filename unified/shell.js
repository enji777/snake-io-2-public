import {skinFor} from './skins.js';
import * as recovery from './recovery.js';
const requestTimeoutSignal=recovery.requestTimeoutSignal??(ms=>AbortSignal.timeout(ms));

// Request versions prevent an old guest/profile read from undoing a later login/logout.
export function makeProfileReader({fetch,paint,failed,usePublicNames=false}){
  let version=0;
  async function refresh(signal=requestTimeoutSignal(6000)){
    const request=++version;
    try{
      const response=await fetch('/api/account/me',{cache:'no-store',signal,
        ...(usePublicNames?{headers:{'X-Snake-Profile-Display-Name':'1'}}:{})});
      if(response.status===401||response.status===403){
        if(request!==version)return;
        const body=await response.json().catch(()=>null);
        if(request!==version)return;
        if(body?.error==='staging_access_required')throw Error('staging_access_required');
        // A proxy error can also be 401. Only the game's explicit response
        // confirms expiry; a malformed reply must not replace the identity.
        if(response.status!==401||body?.error!=='login_required')throw Error('profile_unconfirmed');
        paint(null);return;
      }
      if(!response.ok)throw Error('profile_unavailable');
      const user=await response.json();
      if(request!==version)return;
      // A partial success is not a newer identity or wallet. Leave the last
      // confirmed summary in place and use the ordinary transient retry path.
      if(!user||typeof user.name!=='string'||!user.name.trim()||
         !Number.isSafeInteger(user.balance)||user.balance<0)throw Error('profile_unconfirmed');
      paint(user);
    }catch(error){if(request===version)failed(error);}
  }
  refresh.invalidate=()=>{version++;};
  return refresh;
}

export function mountShell({document,window,fetch}){
  const $=id=>document.getElementById(id);
  const profile=$('shell-profile'),classic=$('shell-classic');
  const profileFrame=$('shell-profile-frame'),classicFrame=$('shell-classic-frame');
  const profileNetworkNote=profile.querySelector?.('[data-profile-network-note]');
  let deferredProfileUrl=null;
  const accountButton=$('shell-account-button'),classicButton=$('shell-classic-button');
  const skinsEntry=$('arcade-skins'), profileEntry=$('arcade-profile');
  const cover=skinsEntry?$('arcade-hero'):null,equipped=skinsEntry?$('arcade-equipped'):null;
  let coverColor=null;
  function paintCover(skin){
    const color=skin?.color??null,label=skin?'Выбран: '+skin.name:'Собери свою змейку';
    if(color!==coverColor&&cover?.style){
      coverColor=color;
      if(color)cover.style.setProperty('--arcade-equipped-color',color);
      else cover.style.removeProperty('--arcade-equipped-color');
    }
    if(equipped&&equipped.textContent!==label)equipped.textContent=label;
  }
  const lobby=$('lobby'),results=$('round-results');
  // The result shortcuts are optional in a cached older document.
  const finalRewardButton=$('open-final-reward-profile'),guestNextButton=$('open-guest-next-profile');
  const finalRewardNote=$('result-reward-note'),gateLink=$('shell-account-access');
  const canOpenProfile=()=>!lobby.hidden||!results.hidden;
  // Do not poll private history while the profile is inaccessible. Gameplay
  // continues on its own stream; the first visible lobby or final reads again.
  const connected=()=>window.navigator?.onLine!==false;
  const canReadProfile=()=>document.visibilityState==='visible'&&canOpenProfile()&&connected();
  const nick=$('join').elements.nick;
  let suggestedNick=null;
  nick.addEventListener('input',()=>{suggestedNick=null;});
  let profileRetryPending=false,profileRetryUsed=false,profileReadInFlight=null;
  let profileGateExpired=false;
  const syncProfileAccess=()=>{
    accountButton.disabled=profileGateExpired||!canOpenProfile();
    for(const entry of [skinsEntry,profileEntry])if(entry){entry.hidden=false;entry.disabled=accountButton.disabled;}
    accountButton.title=profileGateExpired?'Сначала открой вход по коду':accountButton.disabled?'Профиль можно открыть в меню и после матча':'';
    if(gateLink)gateLink.hidden=!profileGateExpired;
  };
  let signedIn=false,identityKnown=false,wasLobby=!lobby.hidden,wasFinished=!results.hidden,resultReturnFocus=null;
  const canOpenFinalReward=()=>!profileGateExpired&&signedIn&&!results.hidden&&finalRewardNote?.dataset?.resultProfile==='1';
  const canOpenGuestNext=()=>!profileGateExpired&&identityKnown&&!signedIn&&!results.hidden&&
    finalRewardNote?.dataset?.resultGuest==='1'&&finalRewardNote.dataset.resultProfile!=='1';
  const syncResultActions=()=>{
    const active=document.activeElement;
    const showReward=canOpenFinalReward(),showGuest=canOpenGuestNext();
    if(finalRewardButton)finalRewardButton.hidden=!showReward;
    if(guestNextButton)guestNextButton.hidden=!showGuest;
    const lostAction=(finalRewardButton&&active===finalRewardButton&&!showReward)||
      (guestNextButton&&active===guestNextButton&&!showGuest);
    // Session or result state can change while a shortcut is focused.
    // Stay beside the accepted result; never send focus into a hidden lobby,
    // a modal, or a match that has already resumed.
    if(!lostAction||profile.open||classic.open||document.visibilityState!=='visible')return;
    if(!results.hidden)results.focus?.({preventScroll:true});
    else if(!lobby.hidden&&!accountButton.disabled)accountButton.focus({preventScroll:true});
  };
  const usePublicNames=document.documentElement?.hasAttribute?.('data-public-display-names')===true;
  const readProfile=makeProfileReader({fetch,usePublicNames,paint(user){
    profileRetryPending=false;profileRetryUsed=false;
    const restoreGateFocus=Boolean(profileGateExpired&&gateLink&&document.activeElement===gateLink&&
      !lobby.hidden&&!profile.open&&!classic.open&&document.visibilityState==='visible');
    profileGateExpired=false;syncProfileAccess();
    if(restoreGateFocus&&!accountButton.disabled)accountButton.focus({preventScroll:true});
    signedIn=Boolean(user);identityKnown=true;syncResultActions();
    $('shell-player').textContent=user?.name||'Гость';
    $('shell-balance').hidden=!user;
    $('shell-balance').textContent=user?user.balance+' монет':'';
    const skin=skinFor(user?.equipped);paintCover(skin);
    $('shell-skin').textContent=user?(skin?'Облик: '+skin.name:'Обычный облик'):'Играй сразу или войди в аккаунт';
    accountButton.textContent=user?'Профиль и скины':'Войти / профиль';
    accountButton.dataset.arcadeLabel=user?.name||'Гость';
    $('shell-reward-note').textContent=user?
      'До 10 монет за обычный матч на время. Войди в аккаунт до входа в комнату.':
      'Без аккаунта тоже можно играть. Гостевые матчи — без наград.';
    $('shell-account-status').textContent='';
    // Never prefill a private login as the public match nickname in this build.
    const roomName=usePublicNames?(typeof user?.displayName==='string'?user.displayName:null):user?.name;
    if(suggestedNick!==null&&nick.value===suggestedNick&&suggestedNick!==roomName){
      nick.value='';suggestedNick=null;
    }
    if(roomName&&!nick.value.trim()&&!lobby.hidden){
      nick.value=roomName;suggestedNick=roomName;
    }
  },failed(error){
    if(error.message==='staging_access_required'){
      const active=document.activeElement,moveFocus=!profileGateExpired&&!lobby.hidden&&!profile.open&&!classic.open&&
        document.visibilityState==='visible'&&[accountButton,skinsEntry,profileEntry].some(button=>button&&active===button);
      profileGateExpired=true;signedIn=false;identityKnown=false;
      syncProfileAccess();syncResultActions();
      $('shell-player').textContent='Профиль недоступен';
      $('shell-balance').hidden=true;$('shell-balance').textContent='';
      $('shell-skin').textContent='';paintCover(null);
      accountButton.textContent='Войти / профиль';accountButton.dataset.arcadeLabel='Профиль недоступен';
      $('shell-reward-note').textContent='';
      if(suggestedNick!==null&&nick.value===suggestedNick)nick.value='';
      suggestedNick=null;
      $('shell-account-status').textContent='Доступ к закрытому тесту истёк. Введи код доступа, а не пароль аккаунта.';
      if(moveFocus)gateLink?.focus({preventScroll:true});
      return;
    }
    if(profileGateExpired)return;
    if(!signedIn&&!profileRetryUsed)profileRetryPending=true;
    $('shell-account-status').textContent=signedIn||profileRetryPending?
      'Профиль временно недоступен. Попробуем обновить его снова.':
      'Профиль временно недоступен.';
  }});

  function refresh({coalesce=false}={}){
    if(!canReadProfile())return;
    // Focus and visibility can both fire when returning to the same tab.
    // Do not discard the answer to an equivalent read already underway.
    // Account-change, online and match-result events still start a fresh read.
    if(coalesce&&profileReadInFlight)return profileReadInFlight.promise;
    profileReadInFlight?.controller.abort();
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),6000);
    controller.signal.addEventListener('abort',()=>clearTimeout(timeout),{once:true});
    const flight={controller,promise:readProfile(controller.signal)};
    profileReadInFlight=flight;
    void flight.promise.finally(()=>{
      clearTimeout(timeout);
      if(profileReadInFlight===flight)profileReadInFlight=null;
    });
    return flight.promise;
  }

  // A soft keyboard can shrink the visible viewport without changing dvh.
  // Limit only the open profile, not the arena or the user's pinch zoom.
  const profileViewport=window.visualViewport;
  let previousVisual='';
  function updateProfileVisibleBounds(){
    if(!profile.style)return;
    const layout=Math.max(document.documentElement?.clientHeight??0,window.innerHeight??0);
    const height=profileViewport?.height,offset=profileViewport?.offsetTop,scale=profileViewport?.scale;
    let top=0,bottom=0;
    if(profile.open&&Number.isFinite(layout)&&Number.isFinite(height)&&Number.isFinite(offset)&&
       Number.isFinite(scale)&&Math.abs(scale-1)<0.02&&height>=120&&layout-height>=72){
      top=Math.round(Math.max(0,Math.min(offset,layout-120)));
      bottom=Math.round(Math.max(0,layout-top-height));
    }
    const key=top+':'+bottom;
    if(key===previousVisual)return;
    previousVisual=key;
    if(top||bottom){
      profile.style.setProperty('--profile-visual-top',top+'px');
      profile.style.setProperty('--profile-visual-bottom',bottom+'px');
    }else{
      profile.style.removeProperty('--profile-visual-top');
      profile.style.removeProperty('--profile-visual-bottom');
    }
  }
  profileViewport?.addEventListener?.('resize',updateProfileVisibleBounds);
  profileViewport?.addEventListener?.('scroll',updateProfileVisibleBounds);
  window.addEventListener('resize',updateProfileVisibleBounds);
  function syncModalState(){
    document.body.classList.toggle('shell-modal-open',profile.open||classic.open);
    updateProfileVisibleBounds();
  }
  function open(dialog,frame,url){
    if(dialog.open||(dialog===profile?profileGateExpired||!canOpenProfile():lobby.hidden))return;
    if(typeof dialog.showModal!=='function'){
      // Browsers without native dialogs can still open the same-origin
      // standalone profile or Classic page after the player's click.
      if(dialog===profile&&!connected()){
        $('shell-account-status').textContent='Нет связи. Профиль можно открыть после подключения.';
        return;
      }
      const standalone=new URL(url,window.location.origin);
      standalone.searchParams.delete('embed');
      window.location.assign(standalone.pathname+standalone.search);
      return;
    }
    window.dispatchEvent(new Event('blur'));
    if(dialog===profile&&profileNetworkNote){
      const waiting=!connected();
      deferredProfileUrl=waiting?url:null;frame.hidden=waiting;
      profileNetworkNote.hidden=!waiting;
      profileNetworkNote.textContent=waiting?'Нет связи. Открою профиль, когда подключение восстановится.':'';
      if(waiting)frame.removeAttribute('src');else frame.src=url;
    }else frame.src=url;
    dialog.showModal();syncModalState();return true;
  }
  // Escape in a nested document does not reach the outer dialog in Chromium.
  // Leave the classic game's own Escape/pause shortcut alone.
  profileFrame.addEventListener('load',()=>{
    if(!profile.open)return;
    const inner=profileFrame.contentDocument;
    if(!inner||inner.location.pathname!=='/profile')return;
    inner.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||event.repeat)return;
      // The inner modal owns Escape; its native cancel must run in this document.
      if(inner.getElementById('shop-confirm')?.open)return;
      event.preventDefault();profile.close();
    });
  });
  accountButton.addEventListener('click',()=>{
    if(open(profile,profileFrame,'/profile?embed=1'))resultReturnFocus=null;
  });
  for(const entry of [profileEntry,skinsEntry])entry?.addEventListener('click',()=>{
    const url=entry===skinsEntry&&signedIn?'/profile?embed=1&view=shop':'/profile?embed=1';
    if(open(profile,profileFrame,url))resultReturnFocus=entry;
  });
  finalRewardButton?.addEventListener('click',()=>{
    if(canOpenFinalReward()&&open(profile,profileFrame,'/profile?embed=1&view=matches'))resultReturnFocus=finalRewardButton;
  });
  guestNextButton?.addEventListener('click',()=>{
    if(canOpenGuestNext()&&open(profile,profileFrame,'/profile?embed=1'))resultReturnFocus=guestNextButton;
  });
  const capacityClassic=$('lobby-capacity-classic');
  let classicReturnFocus=null;
  classicButton.addEventListener('click',()=>{
    if(open(classic,classicFrame,'/offline?embed=1'))classicReturnFocus=null;
  });
  capacityClassic?.addEventListener('click',()=>{
    if(!capacityClassic.hidden&&open(classic,classicFrame,'/offline?embed=1'))classicReturnFocus=capacityClassic;
  });
  // A standalone client or a cached old shell has no wired fallback action.
  capacityClassic?.setAttribute('data-classic-ready','true');
  for(const [dialog,frame] of [[profile,profileFrame],[classic,classicFrame]]){
    for(const kind of ['keydown','keyup'])dialog.addEventListener(kind,event=>event.stopPropagation());
    dialog.addEventListener('close',()=>{
      // A native close event may run after the player reopened this dialog.
      if(dialog.open)return;
      frame.removeAttribute('src');syncModalState();
      if(dialog===classic){
        const restore=classicReturnFocus;classicReturnFocus=null;
        if(restore&&!lobby.hidden&&!restore.hidden)restore.focus({preventScroll:true});
      }
      if(dialog===profile){
        deferredProfileUrl=null;frame.hidden=false;
        if(profileNetworkNote){profileNetworkNote.hidden=true;profileNetworkNote.textContent='';}
        const restore=resultReturnFocus;resultReturnFocus=null;
        if(restore&&canOpenProfile()){
          const available=restore===finalRewardButton?canOpenFinalReward():
            restore===guestNextButton?canOpenGuestNext():restore===profileEntry||restore===skinsEntry;
          (available&&!restore.hidden?restore:accountButton).focus({preventScroll:true});
        }
        void refresh();
      }
    });
    // The browser retargets a click to the dialog both on the backdrop and
    // when a press inside the header ends outside. Keep drafts on that drag.
    let backdropPress=false;
    const onBackdrop=event=>{
      if(event.target!==dialog)return false;
      const {left,right,top,bottom}=dialog.getBoundingClientRect();
      return event.clientX<left||event.clientX>=right||event.clientY<top||event.clientY>=bottom;
    };
    dialog.addEventListener('pointerdown',event=>{backdropPress=event.button===0&&onBackdrop(event);});
    dialog.addEventListener('pointercancel',()=>{backdropPress=false;});
    dialog.addEventListener('close',()=>{if(!dialog.open)backdropPress=false;});
    dialog.addEventListener('click',event=>{
      const dismiss=backdropPress&&onBackdrop(event);
      backdropPress=false;
      if(dismiss)dialog.close();
    });
  }
  for(const button of document.querySelectorAll('[data-shell-close]'))
    button.addEventListener('click',()=>$(button.dataset.shellClose).close());

  function syncGameState(){
    const inLobby=!lobby.hidden,finished=!results.hidden;
    syncProfileAccess();syncResultActions();
    classicButton.disabled=!inLobby;
    if(!canOpenProfile()&&profile.open)profile.close();
    if(!inLobby&&classic.open)classic.close();
    if((inLobby&&!wasLobby)||(finished&&!wasFinished))void refresh();
    wasLobby=inLobby;wasFinished=finished;
  }
  const observer=new MutationObserver(syncGameState);
  for(const element of [lobby,results])observer.observe(element,{attributes:true,attributeFilter:['hidden']});
  if((finalRewardButton||guestNextButton)&&finalRewardNote)observer.observe(finalRewardNote,{attributes:true,attributeFilter:['data-result-profile','data-result-guest']});
  window.addEventListener('message',event=>{
    if(event.origin!==window.location.origin||event.source!==profileFrame.contentWindow||event.data?.type!=='snake-account-changed')return;
    if(event.data.scopeChanged===true&&!profileGateExpired){
      // A known account boundary is different from a transient network
      // failure: hide the prior summary until the new identity is verified.
      retireProfileRead();signedIn=false;identityKnown=false;syncResultActions();
      $('shell-player').textContent='Проверяю профиль…';
      $('shell-balance').hidden=true;$('shell-balance').textContent='';
      $('shell-skin').textContent='';paintCover(null);
      accountButton.textContent='Войти / профиль';accountButton.dataset.arcadeLabel='Проверяю профиль';
      $('shell-reward-note').textContent='';
      $('shell-account-status').textContent=connected()
        ?'Проверяю смену аккаунта.':'Нет связи. Проверю профиль после подключения.';
      if(suggestedNick!==null&&nick.value===suggestedNick)nick.value='';
      suggestedNick=null;
    }
    void refresh();
  });
  function resumeProfileOpening(){
    if(!deferredProfileUrl||!profile.open||profileGateExpired||!canReadProfile())return;
    const url=deferredProfileUrl;deferredProfileUrl=null;
    profileFrame.hidden=false;profileNetworkNote.hidden=true;profileNetworkNote.textContent='';
    profileFrame.src=url;
  }
  const refreshForeground=()=>{resumeProfileOpening();void refresh({coalesce:true});};
  window.addEventListener('focus',refreshForeground);
  // Connectivity can return without a focus change after the timed retry.
  window.addEventListener('online',()=>{resumeProfileOpening();void refresh();});
  function retireProfileRead(){
    // A read begun before the tab was hidden may carry an older cookie.
    // Do not let it paint or keep the next foreground read coalesced.
    readProfile.invalidate();
    const retired=profileReadInFlight;
    profileReadInFlight=null;retired?.controller.abort();
  }
  window.addEventListener('offline',()=>{
    retireProfileRead();
    if(canOpenProfile()&&document.visibilityState==='visible'&&!profileGateExpired)
      $('shell-account-status').textContent=signedIn
        ?'Нет связи. Показан последний подтверждённый баланс.'
        :'Нет связи. Проверю профиль после подключения.';
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible')refreshForeground();
    else retireProfileRead();
  });
  window.addEventListener('pagehide',retireProfileRead);
  window.setInterval(()=>{
    if(!canReadProfile()||profileGateExpired||profileReadInFlight)return;
    if(signedIn){void refresh();return;}
    // A guest or unresolved identity gets one automatic recovery attempt,
    // not permanent polling. An authoritative response re-arms recovery.
    if(!profileRetryPending)return;
    profileRetryPending=false;profileRetryUsed=true;void refresh();
  },5000);
  window.addEventListener('pageshow',event=>{if(event.persisted){syncGameState();refreshForeground();}});
  syncGameState();void refresh();
}

if(typeof document!=='undefined')mountShell({document,window,fetch});
