import {closedPgCompactRequest} from './staging/closed-pg-compact.mjs';
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {makeServer,ownedWideTrainingRequest} from "./online/server.mjs";
import {compactLabPage} from "./online/snapshot-transport-v2.mjs";
import {createAccounts} from "./accounts/accounts.mjs";
import {isLocalPostgresClanAdapter,isLocalPostgresClanScrimmageAdapter} from './accounts/postgres-lab/clans-capability.mjs';
import {allowRankedLobbyPresentation,createRankedLobbyHttp,isRankedLobbyPath} from './online/ranked-lobby-http.mjs';
import {createRankedPlayHttp,isRankedPlayPath} from './online/ranked-play-http.mjs';
import {createRankedBoardHttp,isRankedBoardPath} from './online/ranked-board-http.mjs';
import {createRankedReviewHttp,isRankedReviewPath} from './online/ranked-review-http.mjs';
import {createClanTeamPlayHttp,isClanTeamPlayPath} from './online/clan-team-play-http.mjs';
import {makeClanTeamPlayRuntime} from './online/clan-team-play-runtime.mjs';
import {createClanCupHttp,isClanCupPath} from './online/clan-cup-http.mjs';
import {localRecoveryOrigin,recoveryRequestAllowed} from "./accounts/recovery-http.mjs";
import {accountExportLocalOrigin,accountExportLocalRequestAllowed} from "./accounts/account-export-local-http.mjs";
import {makeGamePage} from "./unified/page.mjs";
import {makePinnedStockUi,ownsLocalUiRequest} from "./online/stock-ui-bundle.mjs";
import {makeStaticEncoder} from "./online/static-encoding.mjs";
import {ownedPersistentWideRequest,ownedPersistentAccountRequest,ownedPersistentCompactRequest} from "./staging/persistent-lab.mjs";
const html='text/html; charset=utf-8',js='text/javascript; charset=utf-8';
const game=makeGamePage({leaderboard:false});
const leaderboardGame=makeGamePage();
const publicBetaGame=makeGamePage({leaderboard:true,temporaryAccounts:true,publicBeta:true});
const testGame=makeGamePage({temporaryAccounts:true});
const assets=new Map([
 ["/",[game,html]],["/online",[game,html]],["/online/",[game,html]],
 ["/offline",[readFileSync(new URL("./dist/index.html",import.meta.url)),html]],
 ["/profile",[readFileSync(new URL("./accounts/panel.html",import.meta.url)),html]],
 ["/panel.js",[readFileSync(new URL("./accounts/panel.js",import.meta.url)),js]],
 ["/shell.js",[readFileSync(new URL("./unified/shell.js",import.meta.url)),js]],
 ["/shell.css",[readFileSync(new URL("./unified/shell.css",import.meta.url)),"text/css; charset=utf-8"]],
["/leaderboard",[readFileSync(new URL("./unified/leaderboard.html",import.meta.url)),html]],
["/leaderboard.js",[readFileSync(new URL("./unified/leaderboard.js",import.meta.url)),js]],
["/progress",[readFileSync(new URL("./unified/progress.html",import.meta.url)),html]],
["/progress.js",[readFileSync(new URL("./unified/progress.js",import.meta.url)),js]],
 ["/admin",[readFileSync(new URL("./unified/admin.html",import.meta.url)),html]],
 ["/admin.js",[readFileSync(new URL("./unified/admin.js",import.meta.url)),js]]
]);
const ownedNativeRecoveryBindings=new WeakMap();
const ownedNativeOrigin=origin=>{
 if(typeof origin!=='string')return null;
 let url;try{url=localRecoveryOrigin(true,origin,false);}catch{return null;}
 return url.hostname==='127.0.0.1'&&url.port?url.origin:null;
};

// In-process developer bootstrap only, after listening on a verified private
// loopback socket. Never exposed as an endpoint or environment switch.
export async function bindOwnedNativeRecoveryCapability(server,capability){
 const bind=ownedNativeRecoveryBindings.get(server);
 if(!bind)throw new Error('owned_native_recovery_unified_binding_invalid');
 const {isOwnedUnifiedNativeRecoveryCapability}=await import('./accounts/postgres-lab/unified-native-recovery-capability.mjs');
 if(ownedNativeRecoveryBindings.get(server)!==bind||!server.listening)throw new Error('owned_native_recovery_unified_binding_invalid');
 return bind(capability,isOwnedUnifiedNativeRecoveryCapability);
}

const clanRoute=path=>path==='/api/account/clan'||path.startsWith('/api/account/clan/');
const clanForwardingHeader=key=>key==='forwarded'||key==='via'||key==='x-real-ip'||key.startsWith('x-forwarded-');
function allowsLocalClanRequest(req){
 return ownsLocalUiRequest(req)&&req.socket.encrypted!==true&&
  req.headers.host==='127.0.0.1:'+req.socket.localPort&&req.headersDistinct.host?.length===1&&
  (req.headersDistinct.origin?.length??0)<=1&&(req.headersDistinct['sec-fetch-site']?.length??0)<=1&&
  !Object.keys(req.headers).some(clanForwardingHeader);
}

export function makeUnifiedServer(config={}){
 const leaderboardEnabled=!config.requestGate&&config.accounts==null&&(!config.temporaryAccounts||config.publicBeta===true);
 const adminPageEnabled=leaderboardEnabled&&Boolean(config.adminTokenHash);
 const localStaticGzip=config.localStaticGzip===true&&!config.localPinnedUi;
 const shellEncoder=localStaticGzip?makeStaticEncoder(['/shell.js','/shell.css'].map(path=>[path,...assets.get(path)])):null;
 const localClans=config.localClans===true;
 const localClanScrimmage=config.localClanScrimmage===true;
 const localClanTeamPlay=config.localClanTeamPlay===true;
 const localClanTeamHistory=config.localClanTeamHistory===true;
 const localClanCup=config.localClanCup===true;
 const localClanCupConsent=config.localClanCupConsent===true;
 const localClanCupPlay=config.localClanCupPlay===true;
 const localClanCupReplay=config.localClanCupReplay===true;
 const localClanCupDeadline=config.localClanCupDeadline===true;
 const localClanCupWithdraw=config.localClanCupWithdraw===true;
 const localClanCupDraft=config.localClanCupDraft===true;
 const tournamentSessionCookie=config.tournamentSessionCookie===true;
 if(tournamentSessionCookie&&(!localClanCupDraft||config.localRanked===true||
   config.sessionRevocationEnabled===true||config.recoveryEnabled===true||config.accountExportEnabled===true))
  throw Error('tournament_cookie_requires_owned_local_cup');
 if(localClanCupDraft&&!localClanCupWithdraw)throw Error('clan_cup_draft_requires_withdraw');
 if(localClanCupWithdraw&&!localClanCupDeadline)throw Error('clan_cup_withdraw_requires_deadline');
 if(localClanCupDeadline&&!localClanCupReplay)throw Error('clan_cup_deadline_requires_replay');
 if(localClanCupReplay&&!localClanCupPlay)throw Error('clan_cup_replay_requires_play');
 if(localClanCupPlay&&!localClanCupConsent)throw Error('clan_cup_play_requires_consent');
 if(localClanCupConsent&&!localClanCup)throw Error('clan_cup_consent_requires_cup');
 if(localClanCup&&!localClanTeamHistory)throw Error('clan_cup_requires_owned_clan_history');
 if(localClanTeamHistory&&(!localClanTeamPlay||typeof config.dbPath!=='string'||!config.dbPath||
    config.dbPath===':memory:'))throw Error('clan_team_history_requires_owned_file');
 if(localClanTeamPlay&&(!localClanScrimmage||!localClans||config.accounts!=null||config.localPinnedUi))
  throw Error('clan_team_play_requires_owned_loopback_sqlite');
 const postgresScrimmage=isLocalPostgresClanScrimmageAdapter(config.accounts);
 if((postgresScrimmage&&!localClanScrimmage)||localClanScrimmage&&(!localClans||
    config.accounts!=null&&!postgresScrimmage))throw Error('clan_challenges_require_verified_local_clans');
 const localRanked=config.localRanked===true;
 const rankedPlay=config.rankedPlayRuntime??null;
 const rankedBoard=config.rankedBoard??null;
 const rankedReview=config.rankedReview??null;
 if(rankedReview&&(!localRanked||!rankedPlay))throw Error('ranked_review_requires_owned_play');
 if(rankedBoard&&!localRanked)throw Error('ranked_board_requires_owned_loopback');
 const rankedStart=rankedPlay?rankedPlay.start?.bind(rankedPlay):config.rankedStart;
 if(rankedPlay&&(!localRanked||['start','close','view','subscribe','leave','input'].some(k=>typeof rankedPlay[k]!=='function')))
  throw Error('ranked_play_requires_opt_in_runtime');
 if(localRanked&&(config.requestGate||config.temporaryAccounts===true||config.secureCookies===true||
   config.publicOrigin||config.localPinnedUi||typeof config.rankedReadProfile!=='function'||typeof rankedStart!=='function'))
  throw Error('ranked_requires_explicit_owned_loopback');
 const rankedPanel=localRanked?readFileSync(new URL('./unified/ranked-lobby.html',import.meta.url),'utf8'):null;
 const rankedClient=localRanked?readFileSync(new URL('./unified/ranked-lobby.mjs',import.meta.url)):null;
 const rankedArena=rankedPlay?readFileSync(new URL('./unified/ranked-arena.html',import.meta.url),'utf8'):null;
 const rankedArenaJs=rankedPlay?readFileSync(new URL('./unified/ranked-arena.mjs',import.meta.url)):null;
 const rankedArenaCss=rankedPlay?readFileSync(new URL('./unified/ranked-arena.css',import.meta.url)):null;
 const rankedBoardPanel=rankedBoard?readFileSync(new URL('./unified/ranked-board.html',import.meta.url),'utf8'):null;
 const rankedBoardJs=rankedBoard?readFileSync(new URL('./unified/ranked-board.mjs',import.meta.url)):null;
 const rankedBoardCss=rankedBoard?readFileSync(new URL('./unified/ranked-board.css',import.meta.url)):null;
 const rankedReviewPanel=rankedReview?readFileSync(new URL('./unified/ranked-review.html',import.meta.url),'utf8'):null;
 const rankedReviewJs=rankedReview?readFileSync(new URL('./unified/ranked-review.mjs',import.meta.url)):null;
 const rankedReviewCss=rankedReview?readFileSync(new URL('./unified/ranked-review.css',import.meta.url)):null;


 const postgresClans=isLocalPostgresClanAdapter(config.accounts);
 if((postgresClans&&!localClans)||localClans&&((config.accounts!=null&&!postgresClans)||
   config.temporaryAccounts===true||config.requestGate||config.secureCookies===true||config.publicOrigin))
  throw Error('clans_require_explicit_owned_loopback');
 const clanPanel=localClans?readFileSync(new URL('./accounts/clans-panel.html',import.meta.url),'utf8'):null;
 const clanClient=localClans?readFileSync(new URL('./accounts/clans-ui.mjs',import.meta.url)):null;
 const scrimmagePanel=localClanScrimmage?readFileSync(new URL('./accounts/clan-scrimmage-panel.html',import.meta.url),'utf8'):null;
 const scrimmageJs=localClanScrimmage?readFileSync(new URL('./accounts/clan-scrimmage-panel.mjs',import.meta.url)):null;
 const scrimmageCss=localClanScrimmage?readFileSync(new URL('./accounts/clan-scrimmage-panel.css',import.meta.url)):null;
 const teamPanel=localClanTeamPlay?readFileSync(new URL('./unified/clan-team-play.html',import.meta.url),'utf8'):null;
 const teamJs=localClanTeamPlay?readFileSync(new URL('./unified/clan-team-play.mjs',import.meta.url)):null;
 const teamCss=localClanTeamPlay?readFileSync(new URL('./unified/clan-team-play.css',import.meta.url)):null;
 const cupJs=localClanCup?readFileSync(new URL('./unified/clan-cup.mjs',import.meta.url)):null;
 const cupCss=localClanCup?readFileSync(new URL('./unified/clan-cup.css',import.meta.url)):null;
 const cupPanel=localClanCup?'<link rel="stylesheet" href="/clan-cup.css"><section id="clan-cup"'+
  (localClanCupConsent?' data-clan-cup-consent':'')+(localClanCupPlay?' data-clan-cup-play':'')+(localClanCupReplay?' data-clan-cup-replay':'')+(localClanCupDeadline?' data-clan-cup-deadline':'')+(localClanCupWithdraw?' data-clan-cup-withdraw':'')+(localClanCupDraft?' data-clan-cup-draft':'')+' hidden></section><script type="module" src="/clan-cup.mjs"></script>':'';
 const onError=config.onError??(error=>console.error("Account persistence:",error.message));
 const sessionRevocationEnabled=config.sessionRevocationEnabled===true;
 const ownedAccount=ownedPersistentAccountRequest(config);
 const ownedCompact=ownedPersistentCompactRequest(config)??closedPgCompactRequest(config);
 const privateSnapshotWireV2=config.privateSnapshotWireV2===true&&config.temporaryAccounts!==true;
 const privateSnapshotWireV3=config.privateSnapshotWireV3===true&&config.temporaryAccounts!==true;
 const privateReadiness=config.privateReadiness===true&&config.temporaryAccounts!==true&&!config.requestGate;
 const privateRoundDiagnostics=config.privateRoundDiagnostics===true&&!config.requestGate&&
   config.temporaryAccounts!==true&&config.accounts==null&&config.secureCookies!==true;
 const privateWideTraining=config.privateWideTraining===true&&config.temporaryAccounts!==true&&
  !config.requestGate&&config.accounts==null&&config.secureCookies!==true&&!privateSnapshotWireV2&&!privateSnapshotWireV3;
 const stagedWideTrainingRequest=config.temporaryAccounts===true&&config.dbPath===':memory:'&&
  config.accounts==null&&typeof config.requestGate==='function'&&typeof config.stagedWideTrainingRequest==='function'
  ?config.stagedWideTrainingRequest:ownedPersistentWideRequest(config);
 if(config.localPinnedUi&&(config.localPinnedUi!==true||config.requestGate||config.accounts||
   config.secureCookies||config.temporaryAccounts||privateSnapshotWireV2||privateSnapshotWireV3||
   privateWideTraining||stagedWideTrainingRequest||ownedCompact))
  throw Error('pinned_ui_requires_owned_stock_server');
 const pinned=config.localPinnedUi?makePinnedStockUi(leaderboardEnabled?leaderboardGame:game,{shell:true}):null;
 const recoveryEnabled=config.recoveryEnabled===true&&config.accounts==null;
 const recoveryOrigin=localRecoveryOrigin(recoveryEnabled,config.publicOrigin,config.secureCookies===true);
 const nativeOrigin=config.accounts!=null&&typeof config.accounts.ownedLocalRecoveryAvailable==='function'&&
   config.temporaryAccounts!==true&&!config.requestGate&&config.secureCookies!==true?ownedNativeOrigin(config.publicOrigin):null;
 const nativeRecoveryEligible=nativeOrigin!==null;
 let nativeRecovery=null;
 const recoveryAssets=(recoveryOrigin||nativeRecoveryEligible||ownedAccount?.recovery)?new Map(
  ['recovery-bridge.mjs','recovery-bridge-client.mjs','recovery-ui.mjs']
   .map(name=>['/'+name,[readFileSync(new URL('./accounts/'+name,import.meta.url)),js]])
 ):null;
 const accountExportEnabled=config.accountExportEnabled===true&&config.accounts==null&&!config.requestGate&&
   config.temporaryAccounts!==true&&config.secureCookies!==true;
 const accountExportOrigin=accountExportLocalOrigin(accountExportEnabled,config.publicOrigin,false);
 const exportUi=(accountExportOrigin||ownedAccount?.accountExport)?readFileSync(new URL('./accounts/account-export-ui.mjs',import.meta.url)):null;
 const exportPanel=(accountExportOrigin||ownedAccount?.accountExport)?readFileSync(new URL('./accounts/account-export-panel.html',import.meta.url),'utf8'):null;
 const accounts=config.accounts??createAccounts({...config,progressEnabled:leaderboardEnabled,sessionRevocationEnabled,recoveryEnabled,accountExportEnabled,clansEnabled:localClans,clanScrimmageEnabled:localClanScrimmage,clanTeamPlayEnabled:localClanTeamPlay,clanTeamHistoryEnabled:localClanTeamHistory,clanCupEnabled:localClanCup,clanCupConsentEnabled:localClanCupConsent,clanCupPlayEnabled:localClanCupPlay,clanCupReplayEnabled:localClanCupReplay,clanCupDeadlineEnabled:localClanCupDeadline,clanCupWithdrawEnabled:localClanCupWithdraw,clanCupDraftEnabled:localClanCupDraft,tournamentSessionCookie,durableSimulation:true,onError});
 const rankedHttp=localRanked?createRankedLobbyHttp({
  sessionUser:accounts.sessionUser,readProfile:config.rankedReadProfile,start:rankedStart,now:config.rankedNow,readPlay:rankedPlay?.view.bind(rankedPlay)??null
 }):null;
 const rankedPlayHttp=rankedPlay?createRankedPlayHttp({sessionUser:accounts.sessionUser,runtime:rankedPlay}):null;
 const rankedBoardHttp=rankedBoard?createRankedBoardHttp({sessionUser:accounts.sessionUser,board:rankedBoard}):null;
 const rankedReviewHttp=rankedReview?createRankedReviewHttp({sessionUser:accounts.sessionUser,review:rankedReview}):null;
 const teamRuntime=localClanTeamPlay?makeClanTeamPlayRuntime({
  ...config.localClanTeamOptions,readRoster:accounts.readClanPlayRoster,matchStore:accounts.clanTeamMatchStore
 }):null;
 const teamHttp=teamRuntime?createClanTeamPlayHttp({sessionUser:accounts.sessionUser,runtime:teamRuntime,
  readHistory:accounts.clanTeamMatchStore?.readOwn??null,allowCupPlay:localClanCupPlay,tournamentSessionCookie}):null;
 const cupHttp=localClanCup?createClanCupHttp({sessionUser:accounts.sessionUser,store:accounts.clanCupStore,
  consent:accounts.cupConsent,progress:accounts.cupProgress,draft:accounts.cupDraft,readRoster:accounts.readClanTeamRoster}):null;
 const stopPrivatePlay=()=>{rankedPlayHttp?.close();rankedPlay?.close();teamHttp?.close();teamRuntime?.close();};
 const drain=()=>{
  try{
   const result=accounts.drainMatchOutbox();
   if(result&&typeof result.then==='function')Promise.resolve(result).catch(onError);
  }catch(error){onError(error);}
 };
 const gameplayV2=config.gameplayV2??(process.env.SNAKE_GAMEPLAY_V2==='1');
 const quickBotFillMs=config.quickBotFillMs??(leaderboardEnabled?15000:0);
 const configuredGame=gameplayV2===true||config.publicBeta===true||quickBotFillMs>0?
  makeGamePage({leaderboard:leaderboardEnabled,temporaryAccounts:config.temporaryAccounts===true,
   publicBeta:config.temporaryAccounts===true&&leaderboardEnabled,gameplayV2,quickBotFillMs}):null;
 const server=makeServer({
  localStaticGzip,
  maxRooms:config.maxRooms,maxPlayers:config.maxPlayers,sessionMs:config.sessionMs,secureResumeCookies:config.secureCookies===true,resumeOrigin:config.publicOrigin,
  emptyMs:config.emptyMs,quickLeaseMs:config.quickLeaseMs,quickBotFillMs,gameplayV2,roundOptions:config.roundOptions,privateSnapshotWireV2,privateSnapshotWireV3,privateReadiness,
  readinessAuthorityAvailable:config.readinessAuthorityAvailable,privateRoundDiagnostics,privateWideTraining,
  stagedWideTrainingRequest,matchAccounts:{
  identity:accounts.roomIdentity,
  rewardPolicy:accounts.rewardPolicy,
  start:accounts.beginTimedMatch,
  abortStart:accounts.abortTimedStart,
  record:(match,{durable=false}={})=>{
    const receipt=durable?accounts.commitTimedFinal(match):accounts.enqueueMatch(match);
    if(receipt&&typeof receipt.then==='function')return Promise.resolve(receipt).then(()=>{drain();});
    drain();
  }
 },handleExtra:async(req,res,url)=>{
  if(config.requestGate&&await config.requestGate(req,res,url))return true;
  if(!adminPageEnabled&&['/admin','/admin.js'].includes(url.pathname))return false;
  if(!leaderboardEnabled&&['/leaderboard','/leaderboard.js','/api/account/leaderboard','/progress','/progress.js','/api/account/progress','/api/account/daily','/api/account/quests/claim','/api/account/display-name'].includes(url.pathname))return false;
  if(tournamentSessionCookie&&!allowsLocalClanRequest(req))return false;
  const clansAllowed=localClans&&allowsLocalClanRequest(req);
  const teamAllowed=localClanTeamPlay&&clansAllowed&&allowRankedLobbyPresentation(req);
  if(teamAllowed&&isClanTeamPlayPath(url.pathname)&&await teamHttp(req,res,url.pathname))return true;
  if(teamAllowed&&cupHttp&&isClanCupPath(url.pathname)&&await cupHttp(req,res,url.pathname))return true;
  const rankedAllowed=localRanked&&allowRankedLobbyPresentation(req);
  if(rankedAllowed&&isRankedLobbyPath(url.pathname)&&await rankedHttp(req,res,url.pathname))return true;
  if(rankedAllowed&&rankedPlayHttp&&isRankedPlayPath(url.pathname)&&await rankedPlayHttp(req,res,url.pathname))return true;
  if(rankedAllowed&&rankedBoardHttp&&isRankedBoardPath(url.pathname)&&await rankedBoardHttp(req,res,url))return true;
  if(rankedAllowed&&rankedReviewHttp&&isRankedReviewPath(url.pathname)&&await rankedReviewHttp(req,res,url))return true;

  if(localClans&&!clansAllowed&&(clanRoute(url.pathname)||clanRoute((req.url||'').split('?',1)[0])))
   return false;
  const pinnedForRequest=pinned&&ownsLocalUiRequest(req);
  if(pinnedForRequest&&pinned.serve(req,res,url.pathname))return true;
  let releaseMutation;
  if(config.accountMutationFence&&req.method!=='GET'&&req.method!=='HEAD'&&
     (url.pathname.startsWith('/api/account/')||req.url.startsWith('/api/account/'))){
   releaseMutation=config.accountMutationFence.enter();
   if(releaseMutation===null){
    if(!res.destroyed&&!res.writableEnded){
     res.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
     res.end('{"error":"account_maintenance"}');
    }
    return true;
   }
  }
  try{
   const nativeReady=nativeRecovery!==null&&accounts.ownedLocalRecoveryAvailable()===true;
   if(nativeReady&&url.pathname.startsWith('/api/account/recovery/')&&
      await nativeRecovery.handle(req,res,url,accounts))return true;
   if(await accounts.handle(req,res))return true;
  }finally{releaseMutation?.();}
  const localRecovery=recoveryRequestAllowed(req,recoveryOrigin)||
   (ownedAccount?.recovery===true&&req.method==='GET'&&ownedAccount.allow(req)&&
    (req.url==='/profile'||req.url==='/profile?embed=1'||recoveryAssets.has(req.url)))||
   (nativeRecovery!==null&&accounts.ownedLocalRecoveryAvailable()===true&&nativeRecovery.allowsPresentation(req,accounts));
  const localExport=(accountExportOrigin&&accountExportLocalRequestAllowed(req,accountExportOrigin))||
   (ownedAccount?.accountExport===true&&req.method==='GET'&&ownedAccount.allow(req)&&
    (req.url==='/profile'||req.url==='/profile?embed=1'||req.url==='/account-export-ui.mjs'));
  const asset=assets.get(url.pathname)??(localRecovery?recoveryAssets?.get(url.pathname):null)??
   (localExport&&url.pathname==='/account-export-ui.mjs'?[exportUi,js]:null)??
   (clansAllowed&&url.pathname==='/clans-ui.mjs'?[clanClient,js]:null)??
   (clansAllowed&&localClanScrimmage&&url.pathname==='/clan-scrimmage-panel.mjs'?[scrimmageJs,js]:null)??
   (clansAllowed&&localClanScrimmage&&url.pathname==='/clan-scrimmage-panel.css'?[scrimmageCss,'text/css; charset=utf-8']:null)??
   (rankedAllowed&&url.pathname==='/ranked-lobby.mjs'?[rankedClient,js]:null)??
   (rankedAllowed&&rankedPlay&&url.pathname==='/ranked-arena.mjs'?[rankedArenaJs,js]:null)??
   (rankedAllowed&&rankedPlay&&url.pathname==='/ranked-arena.css'?[rankedArenaCss,'text/css; charset=utf-8']:null)??
   (rankedAllowed&&rankedBoard&&url.pathname==='/ranked-board.mjs'?[rankedBoardJs,js]:null)??
   (rankedAllowed&&rankedBoard&&url.pathname==='/ranked-board.css'?[rankedBoardCss,'text/css; charset=utf-8']:null)??
   (rankedAllowed&&rankedReview&&url.pathname==='/ranked-review.mjs'?[rankedReviewJs,js]:null)??
   (rankedAllowed&&rankedReview&&url.pathname==='/ranked-review.css'?[rankedReviewCss,'text/css; charset=utf-8']:null)??
   (teamAllowed&&url.pathname==='/clan-team-play.mjs'?[teamJs,js]:null)??
   (teamAllowed&&url.pathname==='/clan-team-play.css'?[teamCss,'text/css; charset=utf-8']:null)??
   (teamAllowed&&cupHttp&&url.pathname==='/clan-cup.mjs'?[cupJs,js]:null)??
   (teamAllowed&&cupHttp&&url.pathname==='/clan-cup.css'?[cupCss,'text/css; charset=utf-8']:null);
  if(!asset||req.method!=="GET")return false;
  const [original,type]=asset;
  const isOffline=url.pathname==="/offline";
  const isGame=url.pathname==="/"||url.pathname==="/online"||url.pathname==="/online/";
  let body=original;
  if(isGame)body=configuredGame??(config.temporaryAccounts?(leaderboardEnabled?publicBetaGame:testGame):
   (leaderboardEnabled?leaderboardGame:game));
  if(isGame)body=pinnedForRequest?pinned.html:compactLabPage(body,req,url,privateSnapshotWireV2,privateSnapshotWireV3,ownedCompact?.(req));
  if(isGame&&gameplayV2)body=String(body).replace('name="mode" aria-describedby="room-mode-details"','name="mode" data-gameplay-v2="1" aria-describedby="room-mode-details"');
  if(isGame&&rankedAllowed)body=String(body).replace('<!-- local-ranked-lobby -->',rankedPanel+(rankedArena??'')+(rankedReviewPanel??'')+(rankedBoardPanel??''));
  if(isGame&&teamAllowed)body=String(body).replace('<!-- local-clan-team-lobby -->',
   (localClanTeamHistory?String(teamPanel).replace('id="clan-team-play"',
    'id="clan-team-play" data-clan-team-history'+(localClanCupPlay?' data-clan-team-cup-play':'')):teamPanel)+cupPanel);
  const stagedWide=isGame&&stagedWideTrainingRequest?.(req)===true;
  if(isGame&&(stagedWide||ownedWideTrainingRequest(req,privateWideTraining))){
   body=String(body).replace('<!-- local-wide-training -->',
     '<div class="wide-training-entry"><button id="wide-training" type="button" class="secondary" hidden>Большая арена · тренировка с ботами</button><button id="wide-challenge" type="button" class="secondary" hidden aria-describedby="wide-challenge-note">Большая арена · задание на 3 бонуса</button><p id="wide-challenge-note" class="mode-note">Подбери магнит и щит, пройди через портал. В любом порядке. Щит защищает от тела змеи, но не от стен.</p><p class="mode-note">'+
     (stagedWide?'Закрытый тест · без наград':'Локальный тест · без наград')+'</p></div>');
  }
  if(config.publicBeta===true&&config.temporaryAccounts===true){
   const betaNotice=url.pathname==='/progress'?
    'Уровни, задания и заработанные монеты сбрасываются при перезапуске сервера.':
    url.pathname==='/leaderboard'?'Таблица лидеров сбрасывается при перезапуске сервера.':'';
   if(betaNotice)body=String(body).replace('<!-- temporary-beta-notice -->',
    '<p class="beta-storage-note" id="beta-storage-note"><strong>Открытая бета.</strong> '+betaNotice+' Это может случиться и без обновления игры.</p>');
  }
  if(config.temporaryAccounts&&url.pathname==="/profile"){
   body=String(body)
    .replace('<body><main>','<body><main><p id="temporary-profile-warning" class="reward-note temporary-profile-notice"><strong>Тестовый профиль.</strong> Аккаунты, монеты, облики и история сбрасываются при перезапуске.'+(config.publicBeta===true?' Это может случиться и без обновления игры.':'')+' Придумай отдельный пароль, который нигде больше не используешь.</p>')
    .replace('<input name="password" type="password"','<input name="password" type="password" aria-describedby="temporary-profile-warning"')
    .replace('<h2 id="history-title" tabindex="-1">Последние матчи</h2>',
      '<h2 id="history-title" tabindex="-1" aria-describedby="temporary-history-warning">Последние матчи</h2><p id="temporary-history-warning" class="reward-note temporary-profile-notice">Это тестовая история матчей. Она сбрасывается при перезапуске.</p>');
  }
  if((sessionRevocationEnabled||ownedAccount?.sessionRevocation===true&&ownedAccount.allow(req)&&
      (req.url==='/profile'||req.url==='/profile?embed=1'))&&url.pathname==="/profile"){
   body=String(body).replace('<html lang="ru">','<html lang="ru" data-session-revocation-ui>');
  }
  if(localRecovery&&url.pathname==="/profile"){
   body=String(body).replace('<html lang="ru"','<html lang="ru" data-account-recovery-ui')
    .replace('<span id="auth-recovery-unavailable">','<span id="auth-recovery-unavailable" hidden>')
    .replace('<script src="/panel.js" type="module"></script>','<script src="/recovery-bridge.mjs" type="module"></script>');
  }
  if(localExport&&url.pathname==='/profile'){
   body=String(body).replace('<html lang="ru"','<html lang="ru" data-local-account-export')
    .replace('<!--LOCAL_ACCOUNT_EXPORT_PANEL-->',exportPanel);
  }
  if(clansAllowed&&url.pathname==='/profile'){
   body=String(body).replace('<!-- local-clans-ui -->',clanPanel);
   if(localClanScrimmage)body=body.replace('<!-- local-clan-scrimmage -->',scrimmagePanel);
  }
  const embedded=url.searchParams.get("embed")==="1"&&(isOffline||url.pathname==="/profile");
  const ancestors=embedded?"'self'":"'none'";
  const csp=isGame?
   "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'":
   isOffline?"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:; frame-ancestors "+ancestors+"; base-uri 'none'":
   "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors "+ancestors+"; base-uri 'none'; form-action 'none'";
  const headers={"Content-Type":type,"Content-Security-Policy":csp,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
  if(shellEncoder&&ownsLocalUiRequest(req)&&(url.pathname==='/shell.js'||url.pathname==='/shell.css')){
   for(const [key,value] of Object.entries(headers))res.setHeader(key,value);
   if(shellEncoder(req,res,url.pathname))return true;
  }
  res.writeHead(200,headers);res.end(body);return true;
 }},config);
 if(nativeRecoveryEligible)ownedNativeRecoveryBindings.set(server,(capability,verified)=>{
  if(nativeRecovery!==null||accounts.ownedLocalRecoveryAvailable()!==true||
     !verified(capability,accounts,server,nativeOrigin))
   throw new Error('owned_native_recovery_unified_binding_invalid');
  nativeRecovery=capability;
  return true;
 });
 let worker;
 server.once("listening",()=>{
  drain();
  worker=setInterval(drain,1000);
  worker.unref();
 });
 let closing;
 const close=()=>closing??=Promise.resolve().then(()=>accounts.close());
 server.once("close",()=>{ownedNativeRecoveryBindings.delete(server);nativeRecovery?.revoke();clearInterval(worker);stopPrivatePlay();void close().catch(onError);});
 const stopGame=server.stop;
 let stopping;
 server.stop=options=>stopping??=(async()=>{
  ownedNativeRecoveryBindings.delete(server);nativeRecovery?.revoke();stopPrivatePlay();
  try{await stopGame(options);}finally{await close();}
 })();
 return server;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 process.umask(0o077);
 const server=makeUnifiedServer({dbPath:process.env.SNAKE_ACCOUNTS_DB||"snake-accounts.sqlite",secureCookies:process.env.SNAKE_SECURE_COOKIES==="1",publicOrigin:process.env.SNAKE_PUBLIC_ORIGIN});
 server.listen(Number(process.env.PORT||3000),process.env.HOST||"127.0.0.1",()=>console.log("Змейка.io 2.0, порт "+server.address().port));
 for(const sig of ["SIGINT","SIGTERM"])process.once(sig,()=>server.stop());
}
