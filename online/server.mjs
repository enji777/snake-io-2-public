import {closedPgCompactRequest} from '../staging/closed-pg-compact.mjs';
import {createServer} from 'node:http';
import {ownedPersistentStageTransport,ownedPersistentOpsDiagnostics,ownedPersistentCompactRequest,ownedPersistentTimingDiagnostics} from '../staging/persistent-lab.mjs';
import {makeOwnedTimingRing} from './owned-timing.mjs';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {makeRoom, addPlayer, applyInput, respawn, snapshot, step, expirePlayer, addQuickBot} from './game.mjs';
import {createRound,startRound,prepareRound,publishRound,tickRound,roundView} from './round.mjs';
import {skinFor} from './public/skins.js';
import {isRewardRoom,eligibleSeats} from './match-eligibility.mjs';
import {streamHeartbeat} from './heartbeat.mjs';
import {streamCanAccept} from './snapshot-backpressure.mjs';
import {makeQuickAdmissions,quickAttempt} from './quick-admission.mjs';
import {directoryRows,makeRoomPasswords,parseRoomName,roomAccessKinds,validRoomPassword} from './room-directory.mjs';
import {newResumeKey,resumeCookie,matchingResumeCookie,resumeKeyDigest,RESUME_REFRESH_MS} from './resume-key.mjs';
import {compactLabPage,makeCompactLabAssets,makeSnapshotLines,privateWireRequest,offeredSnapshotWire} from './snapshot-transport-v2.mjs';
const startRosterKey=randomBytes(32);
const startRosterPattern=/^[0-9a-f]{24}$/;
const startRosterMembers=(room,at)=>[...room.players.values()].filter(p=>streamLinkLive(p,at));
const startRosterToken=(room,members)=>createHmac('sha256',startRosterKey)
  .update(JSON.stringify([room.code,room.round.number,members.map(p=>p.id)]))
  .digest('hex').slice(0,24);
const gameView=room=>{
  let round=roundView(room);
  if(round&&!room.quick&&!room.training){
    const members=[...room.players.values()];
    const ready=members.filter(p=>p.roomReady&&p.streams.size).map(p=>p.id),
      queued=members.filter(p=>p.queuedNext).map(p=>p.id);
    const connecting=[],disconnected=[];
    const hasView=p=>{
      const response=p?.link?.response;
      return Boolean(response&&p.streams.has(response)&&!response.destroyed&&!response.writableEnded);
    };
    if(round.phase==='waiting')for(const p of members){
      if(hasView(p))continue;
      (p.hasStreamed===true?disconnected:connecting).push(p.id);
    }
    // A final stays readable during the host's reconnect lease. Expose
    // only the host's availability, not a second result or a new phase.
    const host=room.players.get(round.host);
    const hostDisconnected=disconnected.includes(round.host)||
      (round.phase==='finished'&&!room.pendingFinal&&host?.hasStreamed===true&&!hasView(host));
    const startMembers=!room.pendingFinal&&['waiting','finished'].includes(round.phase)
      ?startRosterMembers(room,performance.now()):null;
    if(startMembers||ready.length||queued.length||connecting.length||disconnected.length)
      round={...round,lobby:{ready,queued,
        ...(startMembers?{startRoster:startRosterToken(room,startMembers),startSeats:startMembers.length}:{}),
        ...(hostDisconnected?{hostDisconnected:true}:{}),
        ...(connecting.length?{connecting}:{}),...(disconnected.length?{disconnected}:{})}};
  }
  if(room.rulesV2&&round?.phase==='finished'){
    round={...round,ranking:round.ranking.map(p=>({...p,kills:room.displayKills?.get(p.id)??0}))};
  }
  return {...snapshot(room),round:room.pendingFinal?{...round,phase:'settling',ranking:[],cause:null}:round};
};
import {cleanNick,nickAllowed} from './nick-filter.mjs';
import {renderLobbyHelp} from './lobby-help.mjs';
import {makePinnedStockUi,ownsLocalUiRequest} from './stock-ui-bundle.mjs';
import {makeStaticEncoder} from './static-encoding.mjs';
const guestIndex=readFileSync(new URL('./public/index.html',import.meta.url),'utf8');
const assets=new Map([['/','index.html'],['/style.css','style.css'],['/client.js','client.js'],['/motion.js','motion.js'],['/visual.js','visual.js'],['/recovery.js','recovery.js'],['/skins.js','skins.js'],['/peer-timeline.js','peer-timeline.js'],['/audio.js','audio.js'],['/audio-events.js','audio-events.js'],['/training-lesson.js','training-lesson.js']].map(([url,file])=>{
 return [url,url==='/'?Buffer.from(renderLobbyHelp(guestIndex)):readFileSync(new URL('./public/'+file,import.meta.url))];
}));
const types={'/':'text/html; charset=utf-8','/style.css':'text/css; charset=utf-8','/client.js':'text/javascript; charset=utf-8','/motion.js':'text/javascript; charset=utf-8','/visual.js':'text/javascript; charset=utf-8','/recovery.js':'text/javascript; charset=utf-8','/skins.js':'text/javascript; charset=utf-8','/peer-timeline.js':'text/javascript; charset=utf-8','/audio.js':'text/javascript; charset=utf-8','/audio-events.js':'text/javascript; charset=utf-8','/training-lesson.js':'text/javascript; charset=utf-8'};
const seatView=(room,p)=>({room:room.code,id:p.id,token:p.token,seq:p.seq,mode:room.round?'timed':'sandbox',
 arena:room.arena,training:room.training,
 ...(isRewardRoom(room)&&typeof p.rewardSeat!=='function'?{guestEntry:true}:{}),
 ...(room.quick?{quick:true}:{}),...(room.wideTraining?{wideTraining:true}:{}),
 ...(room.directoryAccess?{listedRoom:true}:{}),
 ...(!room.training&&!room.quick?{roomAccess:room.directoryAccess??'code'}:{}),...(room.name?{roomName:room.name}:{})});
const codeRe=/^[A-HJ-NP-Z2-9]{6}$/;
const roomModes=new Set(['timed','sandbox','training','quick']);
const wideHeader='x-snake-wide-training';
const finalFlushMs=250;
export const ownedWideTrainingRequest=(req,enabled)=>req.socket.localAddress==='127.0.0.1'&&privateWireRequest(req,enabled);

// Omission is the legacy wire shape. Use raw fields so two values cannot
// become one through Node's ordinary case folding and header joining.
function supportedClientProtocol(req){
  let supplied=false;
  for(let i=0;i<req.rawHeaders.length;i+=2){
    if(req.rawHeaders[i].toLowerCase()!=='x-snake-protocol')continue;
    if(supplied||req.rawHeaders[i+1]!=='1')return false;
    supplied=true;
  }
  return true;
}
const roomAlphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(rooms){let code;do{code=Array.from(randomBytes(6),i=>roomAlphabet[i%roomAlphabet.length]).join('')}while(rooms.has(code));return code;}
const nickOf=x=>typeof x==='string'?Array.from(x.trim().replace(/[\p{Cc}\p{Cf}]/gu,'')).slice(0,18).join(''):'';
function streamLinkLive(player,at){
  const link=player.link,response=link?.response;
  return Boolean(response&&!response.destroyed&&!response.writableEnded&&
    player.streams.has(response)&&!link.heartbeat.expired(at));
}
function body(req){
  return new Promise((ok,no)=>{let text='',bad=false;req.setEncoding('utf8');req.on('data',s=>{if(bad)return;text+=s;if(Buffer.byteLength(text)>2048){bad=true;no(413)}});req.on('end',()=>{if(bad)return;try{ok(text?JSON.parse(text):{})}catch{no(400)}});req.on('error',()=>no(400));});
}
// Local supervisor inspection, deliberately not an HTTP resource.
const ownedRoundDiagnostics=new WeakMap(),ownedTimings=new WeakMap();
export function takeOwnedTimingDiagnostics(server,limit){
 return ownedTimings.get(server)?.(limit)??null;
}
export function readOwnedRoundDiagnostics(server){
 return ownedRoundDiagnostics.get(server)?.()??null;
}

export function makeServer({maxRooms=32,maxPlayers=8,sessionMs=60000,emptyMs=120000,quickLeaseMs=15000,quickBotFillMs=0,gameplayV2=false,roundOptions,handleExtra,matchAccounts,secureResumeCookies=false,resumeOrigin,privateSnapshotWireV2=false,privateSnapshotWireV3=false,privateReadiness=false,readinessAuthorityAvailable,privateRoundDiagnostics=false,privateWideTraining=false,stagedWideTrainingRequest,localPinnedUi=false,localStaticGzip=false}={},ownedStageConfig){
  const guestPage=Number.isFinite(quickBotFillMs)&&quickBotFillMs>0?
   Buffer.from(renderLobbyHelp(guestIndex,'guest',{quickBotFillMs})):assets.get('/');
  const staticEncoder=localStaticGzip===true&&!localPinnedUi?makeStaticEncoder([...assets].map(([path,body])=>[path,path==='/'?guestPage:body,types[path]])):null;
  const rooms=new Map(),resStreams=new Set(),joinLimits=new Map();
  const quickAdmissions=makeQuickAdmissions(),roomPasswords=makeRoomPasswords();
  const originFor=req=>resumeOrigin||((secureResumeCookies?'https':'http')+'://'+req.headers.host);
  const compactStreams=new WeakMap(),offeredFinals=new WeakMap();
  const nativeCompact=ownedPersistentCompactRequest(ownedStageConfig)??closedPgCompactRequest(ownedStageConfig);
  const privateWireEnabled=privateSnapshotWireV2===true||privateSnapshotWireV3===true;
  if(localPinnedUi&&(localPinnedUi!==true||ownedStageConfig||privateWireEnabled||privateWideTraining||stagedWideTrainingRequest||secureResumeCookies||handleExtra))
   throw Error('pinned_ui_requires_owned_stock_server');
  const pinned=localPinnedUi?makePinnedStockUi(guestPage):null;
  const wideTrainingRequest=req=>ownedWideTrainingRequest(req,privateWideTraining)||stagedWideTrainingRequest?.(req)===true;
  const labAssets=privateWireEnabled||nativeCompact?makeCompactLabAssets(assets.get('/client.js'),privateSnapshotWireV2===true,privateSnapshotWireV3===true||!!nativeCompact):null;
  let draining,stopping=false,unconfirmedStarts=0;
  // The exact in-process lab factory provides a prevalidated HTTPS instance.
  // Ordinary HTTP and Render callers cannot opt in via a config value.
  const nativeTransport=ownedPersistentStageTransport(ownedStageConfig);
  const server=nativeTransport??createServer();
  const tlsSockets=new Set();
  nativeTransport?.on('connection',socket=>{
    tlsSockets.add(socket);socket.once('close',()=>tlsSockets.delete(socket));
  });
  server.on('request',async(req,res)=>{
    const json=(status,data)=>{if(!res.headersSent&&!res.destroyed){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}};
    const error=(status,code)=>json(status,{error:code});
    try{
      const url=new URL(req.url,'http://local.invalid');const path=url.pathname;
      if(handleExtra&&await handleExtra(req,res,url))return;
      res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; frame-ancestors 'none'");
      res.setHeader('Cache-Control','no-store');
      if(pinned&&ownsLocalUiRequest(req)&&pinned.serve(req,res,path))return;
      const asset=path==='/online'||path==='/online/'?'/':path;
      if(staticEncoder&&ownsLocalUiRequest(req)&&staticEncoder(req,res,asset))return;
      if(req.method==='GET'&&assets.has(asset)){
        const body=assets.get(asset);
        res.writeHead(200,{'Content-Type':types[asset]});
        return res.end(asset==='/'?(pinned&&ownsLocalUiRequest(req)?pinned.html:
          compactLabPage(guestPage,req,url,privateSnapshotWireV2,privateSnapshotWireV3,nativeCompact?.(req))):body);
      }
      if(req.method==='GET'&&labAssets?.has(asset)&&(privateWireRequest(req,privateWireEnabled)||req.url===asset&&nativeCompact?.(req))){
        res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end(labAssets.get(asset));
      }
      if(req.method==='GET'&&path==='/health')return json(200,{ok:true});
      if(req.method==='GET'&&path==='/rooms')return draining||stopping?
        error(503,'server_draining'):json(200,{rooms:directoryRows(rooms,maxPlayers)});
      // Disposable QA only. Keep the existing outer request gate/handlers in
      // front; the optional signal is local knowledge, never a DB probe.
      if(req.method==='GET'&&req.url==='/ready'&&privateWireRequest(req,privateReadiness)){
        const acceptingAdmissions=()=>server.listening&&!draining&&!stopping;
        const ready=acceptingAdmissions()&&knownAuthorityAvailable()&&acceptingAdmissions();
        return json(ready?200:503,{ready});
      }
      if(req.method==='POST'&&(path==='/room'||path==='/quick-admission')){
        const confirmation=path==='/quick-admission';
        const admissionClosed=()=>res.destroyed||res.writableEnded;
        const attempt=quickAttempt(req,originFor(req));
        const digest=attempt?.digest;
        if(attempt?.error)return error(attempt.error==='origin_rejected'?403:400,attempt.error);
        if(confirmation&&!digest)return error(400,'invalid_quick_attempt');
        function replay(record,now){
          const room=rooms.get(record.roomCode),p=room?.players.get(record.seat);
          if(!room?.quick||!p||p.quickAttemptDigest!==digest||p.quickEverStreamed||
             p.quickResumeClaimed||p.disconnectedAt==null||now-p.disconnectedAt>=quickLeaseMs)
            return error(409,'quick_attempt_closed');
          const key=quickAdmissions.keyFor(digest,p);
          res.setHeader('Set-Cookie',resumeCookie({room:room.code,seat:p.id,key,secure:secureResumeCookies}));
          return json(200,seatView(room,p));
        }
        if(admissionClosed())return;
        if(draining)return error(503,'server_draining');
        if(!req.headers['content-type']?.startsWith('application/json'))return error(415,'json_required');
        const src=req.socket.remoteAddress, now=Date.now();
        const rl=joinLimits.get(src)??{at:now,n:0};if(now-rl.at>=60000){rl.at=now;rl.n=0}joinLimits.set(src,rl);
        if(rl.n++>=32)return error(429,'join_rate');
        if(confirmation){
          if(!supportedClientProtocol(req))return error(409,'client_upgrade_required');
          const payload=await body(req);
          if(admissionClosed())return;
          if(draining)return error(503,'server_draining');
          if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length)
            return error(400,'invalid_payload');
          const checkedAt=Date.now(),record=quickAdmissions.find(digest,checkedAt);
          if(!record)return error(404,'quick_attempt_unconfirmed');
          return replay(record,checkedAt);
        }
        const data=await body(req);
        if(admissionClosed())return;
        if(draining)return error(503,'server_draining');
        if(!data||typeof data!=='object'||Array.isArray(data))return error(400,'invalid_payload');
        if(Object.hasOwn(data,'mode')&&!roomModes.has(data.mode))return error(400,'invalid_mode');
        if(!supportedClientProtocol(req))return error(409,'client_upgrade_required');
        const code=typeof data.code==='string'?data.code.trim().toUpperCase():'';
        const quick=data.mode==='quick';
        const nextRound=data.nextRound===true;
        if(Object.hasOwn(data,'nextRound')&&(!nextRound||!code||quick))return error(400,'invalid_next_round');
        const access=Object.hasOwn(data,'roomAccess')?data.roomAccess:'code';
        const hasPassword=Object.hasOwn(data,'roomPassword');
        let roomName='';
        if(Object.hasOwn(data,'roomName')){
          if(code||quick||data.mode==='training')return error(400,'invalid_room_name');
          roomName=parseRoomName(data.roomName);
if(roomName&&!nickAllowed(roomName))return error(400,'invalid_room_name');
          if(roomName===null)return error(400,'invalid_room_name');
        }
        if(!roomAccessKinds.has(access)||(code&&Object.hasOwn(data,'roomAccess'))||
           ((quick||data.mode==='training'&&!code)&&(access!=='code'||hasPassword))||
           (!code&&access!=='password'&&hasPassword))return error(400,'invalid_room_access');
        if(!code&&access==='password'&&!validRoomPassword(data.roomPassword))
          return error(400,'invalid_room_password');
        if(digest&&!quick)return error(400,'invalid_quick_attempt');
        const wide=Object.hasOwn(data,'practice');
        if(wide&&(data.practice!=='wide'||data.mode!=='training'||code||
           req.headers[wideHeader]!=='1'||!wideTrainingRequest(req)))return error(400,'invalid_practice');
        if(quick&&code)return error(400,'quick_code_not_allowed');
        if(quick&&maxPlayers<2)return error(503,'quick_unavailable');
        const nick=cleanNick(nickOf(data.nick))||'Змейка';
        let room, identity;
        if(code){
          if(!codeRe.test(code))return error(400,'invalid_room');
          room=rooms.get(code);if(!room||room.quick||room.wideTraining)return error(404,'room_not_found');
          const validateJoin=()=>{
            if(nextRound&&(room.training||!room.directoryAccess||!room.round||room.round.number<1))return 'next_round_unavailable';
            if(!nextRound&&['countdown','active'].includes(room.round?.phase))return 'round_in_progress';
            if(!nextRound&&room.pendingFinal)return 'settlement_pending';
            if(room.starting)return 'start_pending';
            return null;
          };
          const beforeJoin=validateJoin();if(beforeJoin)return error(409,beforeJoin);
          if(room.directoryAccess==='password'&&!(await roomPasswords.matches(room,data.roomPassword)))
            return error(403,'room_password_required');
          if(admissionClosed())return;
          if(draining)return error(503,'server_draining');
          if(matchAccounts?.identity)identity=await matchAccounts.identity(req);
          // Identity can complete after the browser dropped the response.
          // Recheck on both paths before the synchronous allocation block.
          if(admissionClosed())return;
          if(draining)return error(503,'server_draining');
          // The room may have advanced while waiting on account storage.
          if(rooms.get(code)!==room)return error(404,'room_not_found');
          const afterJoin=validateJoin();if(afterJoin)return error(409,afterJoin);
        }else{
          const arena=data.arena??'night';
          if(arena!=='night'&&arena!=='ice')return error(400,'invalid_arena');
          if(digest){
            const replayAt=Date.now(),record=quickAdmissions.find(digest,replayAt);
            if(record)return record.arena===arena?replay(record,replayAt):error(409,'quick_attempt_conflict');
          }
          const verifier=access==='password'?await roomPasswords.prepare(data.roomPassword):null;
          if(admissionClosed())return;
          if(draining)return error(503,'server_draining');
          // Resolve storage before choosing a queue slot; selection and insertion must not yield.
          if(matchAccounts?.identity)identity=await matchAccounts.identity(req);
          // Identity can complete after the browser dropped the response.
          // Recheck on both paths before the synchronous allocation block.
          if(admissionClosed())return;
          if(draining)return error(503,'server_draining');
          const joinedAt=Date.now();
          if(digest){
            const record=quickAdmissions.find(digest,joinedAt);
            if(record)return record.arena===arena?replay(record,joinedAt):error(409,'quick_attempt_conflict');
            if(!quickAdmissions.available(joinedAt))return error(503,'quick_attempts_busy');
          }
          if(quick){
            const beatAt=performance.now();
            for(const candidate of rooms.values()){
              if(!candidate.quick||candidate.arena!==arena||candidate.round.phase!=='waiting'||candidate.players.size!==1)continue;
              const incumbent=candidate.players.values().next().value;
              if(incumbent.quickEverStreamed){
                // Keep the seat resumable, but don't send a new challenger
                // to a previously connected player without a live link.
                if(!streamLinkLive(incumbent,beatAt))continue;
              }else if(joinedAt-(incumbent.disconnectedAt??incumbent.seen)>=quickLeaseMs)continue;
              room=candidate;break;
            }
          }
          if(!room){
            if(rooms.size>=maxRooms)return error(503,'room_limit');
            room=makeRoom(newCode(rooms),arena,data.mode==='training',wide);
            if(gameplayV2&&!wide)room.rulesV2=true;
            if(quick)room.quick=true;
            if(roomName)room.name=roomName;
            if(access==='open'||access==='password')room.directoryAccess=access;
            if(verifier)roomPasswords.set(room,verifier);
            if(quick||data.mode==='timed'||room.training)room.round=createRound(roundOptions);
            rooms.set(room.code,room);
          }
        }
        if(room.players.size>=(room.quick?2:maxPlayers))return error(409,'room_full');
        if(room.quick){room.quickSoloSince=null;room.quickSoloLink=null;}
        room.touched=Date.now();const p=addPlayer(room,nick,{deferSpawn:nextRound});if(room.round)p.alive=false;
        // Quick is a guest mode, including requests carrying an account cookie.
        if(isRewardRoom(room)&&identity?.rewardSeat)p.rewardSeat=identity.rewardSeat;
        const skin=skinFor(identity?.skin);
        if(skin){p.skin=identity.skin;p.color=skin.color;}
        if(digest)p.quickAttemptDigest=digest;
        const key=digest?quickAdmissions.record(digest,room,p,Date.now()):newResumeKey();
        p.resumeDigest=resumeKeyDigest(key);p.resumeRefreshed=p.seen;p.disconnectedAt=p.seen;
        res.setHeader('Set-Cookie',resumeCookie({room:room.code,seat:p.id,key,secure:secureResumeCookies}));
        return json(201,seatView(room,p));
      }
      const m=/^\/room\/([A-HJ-NP-Z2-9]{6})\/(stream|heartbeat|input|respawn|start-round|ready|leave|leave-waiting|resume)$/.exec(path);
      if(!m)return error(404,'not_found');
      const room=rooms.get(m[1]);if(!room)return error(404,'room_not_found');
      if(room.wideTraining&&(!wideTrainingRequest(req)||
         req.headers[wideHeader]!=='1'))return error(404,'room_not_found');
      if(m[2]==='resume'){
        if(req.method!=='POST')return error(405,'bad_method');
        if(req.headers.origin!==originFor(req)||req.headers['sec-fetch-site']==='cross-site')return error(403,'origin_rejected');
        if(!req.headers['content-type']?.startsWith('application/json'))return error(415,'json_required');
        const {id}=await body(req)??{};
        if(rooms.get(m[1])!==room)return error(404,'room_not_found');
        const who=typeof id==='string'?room.players.get(id):undefined;
        const key=who&&matchingResumeCookie(req.headers.cookie,who.id,who.resumeDigest);
        const now=Date.now();
        const lease=room.quick&&room.round.phase==='waiting'?quickLeaseMs:sessionMs;
        if(!key||(who.disconnectedAt!=null&&now-who.disconnectedAt>=lease))return error(401,'session_unavailable');
        // A cloned tab can carry the same locator and cookie. An automatic
        // restore must never displace a still-connected controller.
        if(req.headers['x-snake-resume-mode']==='automatic'&&streamLinkLive(who,performance.now()))
          return error(409,'resume_in_use');
        // Invalidate the old controller and pending inputs before the old
        // stream's close event can touch the replacement's liveness.
        if(room.quick)who.quickResumeClaimed=true;
        who.link=null;who.boost=false;who.roomReady=false;who.disconnectedAt??=now;
        for(const stream of who.streams){who.streams.delete(stream);stream.destroy();}
        who.token=randomBytes(24).toString('base64url');who.resumeRefreshed=now;
        res.setHeader('Set-Cookie',resumeCookie({room:room.code,seat:who.id,key,secure:secureResumeCookies}));
        return json(200,seatView(room,who));
      }
      const token=/^Bearer ([\w-]{32})$/.exec(req.headers.authorization??'')?.[1];
      const p=token&&[...room.players.values()].find(x=>x.token===token);
      if(!p)return error(401,'session_unavailable');
      if(req.method==='GET'&&m[2]==='stream'){
        const lease=room.quick&&room.round.phase==='waiting'?quickLeaseMs:sessionMs;
        if(!p.streams.size&&p.disconnectedAt!=null&&Date.now()-p.disconnectedAt>=lease)return error(401,'session_unavailable');
        if(p.streams.size>=1)return error(409,'already_streaming');
        p.seen=Date.now();
        const link={response:res,heartbeat:streamHeartbeat(performance.now())};
        p.link=link;
        // A proxy still needs streaming configured correctly. Prevent
        // representation transformation and request unbuffered delivery.
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',
          'Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
        res.flushHeaders();
        p.streams.add(res);resStreams.add(res);
        p.hasStreamed=true;
        p.leaveAfterRound=false;
        if(room.quick)p.quickEverStreamed=true;
        const wire=room.wideTraining||room.rulesV2?null:offeredSnapshotWire(req,privateSnapshotWireV2,privateSnapshotWireV3,nativeCompact?.(req));
        if(wire)compactStreams.set(res,wire);
        res.on('close',()=>{
          p.streams.delete(res);resStreams.delete(res);
          if(p.link===link){p.link=null;p.seen=Date.now();p.disconnectedAt??=p.seen;p.boost=false;p.roomReady=false;}
        });
        res.write('event: welcome\ndata: '+JSON.stringify({id:p.id,seq:p.seq})+'\n\n');
        if(streamCanAccept(res))res.write(makeSnapshotLines(gameView(room))(compactStreams.get(res)));
        return;
      }
      if(req.method!=='POST'||m[2]==='stream')return error(405,'bad_method');
      if(m[2]==='heartbeat'){
        const link=p.link;
        if(!link||link.response.destroyed)return error(409,'stream_required');
        if(!req.headers['content-type']?.startsWith('application/json'))return error(415,'json_required');
        const {proof}=await body(req)??{};
        if(p.link!==link||link.response.destroyed)return error(409,'stream_required');
        if(!link.heartbeat.acknowledge(proof,performance.now()))return error(409,'heartbeat_stale');
        const now=Date.now();
        p.disconnectedAt=null;
        if(now-p.resumeRefreshed>=RESUME_REFRESH_MS){
          const key=matchingResumeCookie(req.headers.cookie,p.id,p.resumeDigest);
          if(key){
            p.resumeRefreshed=now;
            res.setHeader('Set-Cookie',resumeCookie({room:room.code,seat:p.id,key,secure:secureResumeCookies}));
          }
        }
        return json(200,{ok:true});
      }
      if(m[2]==='ready'){
        if(!req.headers['content-type']?.startsWith('application/json'))return error(415,'json_required');
        const link=p.link,request=await body(req);
        if(!request||typeof request.ready!=='boolean'||!Number.isSafeInteger(request.round)||
           Object.keys(request).length!==2)return error(400,'invalid_ready');
        if(draining)return error(503,'server_draining');
        if(!link||p.link!==link||link.response.destroyed||rooms.get(room.code)!==room||
           room.players.get(p.id)!==p||p.token!==token)return error(409,'stream_required');
        if(room.training||room.quick||room.starting||room.pendingFinal||
           !['waiting','finished'].includes(room.round?.phase)||room.round.number!==request.round)
          return error(409,'ready_unavailable');
        p.roomReady=request.ready;
        return json(200,{ok:true});
      }
      if(m[2]==='leave-waiting'||m[2]==='leave'){
        const trainingSwitch=m[2]==='leave-waiting';
        if(!room.round&&!room.directoryAccess||trainingSwitch&&!room.quick)return error(409,'wrong_mode');
        // This compare and removal must not yield: either the second admission
        // won (no mutation), or this is still the only owned waiting seat.
        if(trainingSwitch&&(room.round.phase!=='waiting'||room.starting||room.players.size!==1))
          return error(409,'quick_already_matched');
        if(trainingSwitch&&(!p.link||p.link.response.destroyed||!p.streams.size))
          return error(409,'stream_required');
        if(!p.queuedNext&&['countdown','active'].includes(room.round?.phase)){
          // The committed roster stays in play. An explicit ordinary exit
          // can release its seat only once the immutable round final exists.
          if(!room.quick)p.leaveAfterRound=true;
          p.boost=false;
          for(const stream of p.streams)stream.destroy();
          return json(200,{ok:true});
        }
        room.players.delete(p.id);
        for(const stream of p.streams)stream.destroy();
        // A pre-start storage transaction or a pending final keeps its own
        // authority even when the last watching person leaves. Roster checks
        // abort an abandoned preparation; a computed final still settles.
        if(!room.players.size&&!room.starting&&!room.pendingFinal)rooms.delete(room.code);
        return json(200,trainingSwitch?{ok:true,trainingReady:true}:{ok:true});
      }
      if(m[2]==='start-round'){
        if(draining)return error(503,'server_draining');
        if(room.quick)return error(409,'auto_start');
        if(room.pendingFinal)return error(409,'settlement_pending');
        if(room.starting)return error(409,'start_pending');
        if(!room.round)return error(409,'wrong_mode');
        if(room.players.values().next().value!==p)return error(403,'not_host');
        if(['active','countdown'].includes(room.round.phase))return error(409,'round_already_started');
        if(!p.streams.size)return error(409,'stream_required');
        if(isRewardRoom(room)&&!supportedClientProtocol(req))return error(409,'client_upgrade_required');
        const startHeaders=isRewardRoom(room)?req.headersDistinct['x-snake-start-roster']:undefined;
        const attemptRound=room.round.number;
        const streamMembers=[...room.players.values()].filter(q=>q.streams.size);
        if(startHeaders){
          const live=startRosterMembers(room,performance.now());
          // Reject duplicate/coalesced fields and compare before any DB work.
          // While an expired SSE response awaits cleanup, prepareRound's raw
          // stream list could differ from the live roster shown to the host.
          if(startHeaders.length!==1||!startRosterPattern.test(startHeaders[0])||
            live.length!==streamMembers.length||startHeaders[0]!==startRosterToken(room,live))
            return error(409,'roster_changed');
        }
        room.starting=true;
        const ready=streamMembers.map(q=>({q,token:q.token,link:q.link}));
        const sameRoster=()=>{
          const current=[...room.players.values()].filter(q=>q.streams.size);
          return rooms.get(room.code)===room&&room.round.number===attemptRound&&
            room.players.values().next().value===p&&p.token===token&&
            current.length===ready.length&&ready.every((entry,i)=>entry.q===current[i]&&
              entry.q.token===entry.token&&entry.q.link===entry.link&&!entry.link?.response.destroyed)&&
            (!startHeaders||startRosterMembers(room,performance.now()).length===ready.length);
        };
        let persisted=null;
        try{
          const checkEligibility=async()=>new Map(await Promise.all(ready.map(async ({q})=>[q.id,await q.rewardSeat?.()])));
          const checked=matchAccounts&&isRewardRoom(room)?await checkEligibility():new Map();
          if(draining)return error(503,'server_draining');
          if(!sameRoster())return error(409,'roster_changed');
          const start=prepareRound(room,p,undefined,{requireCompleteRoster:!!startHeaders||(checked.size>0&&[...checked.values()].some(x=>x!=null))});
          if(typeof start==='string')return error(start==='not_host'?403:409,start);
          const seats=eligibleSeats(room,start.roster.values(),checked);
          const id=seats.size?randomUUID():null;
          if(id&&matchAccounts?.start){
            let crossedIO=false;
            try{
              const put=matchAccounts.start({matchId:id,room:room.code,round:attemptRound+1,arena:room.arena,seed:start.seed,
                rulesVersion:'online-rules-v1',roster:[...start.roster.keys()].map(seat=>({seat,account:seats.get(seat)??null}))});
              if(put&&typeof put.then==='function'){crossedIO=true;await put;}
              persisted=id;
            }catch(cause){
              // A missing storage acknowledgement can conceal a persisted
              // preparation even if this failure predated the stop request.
              unconfirmedStarts++;
              console.error('Timed match start unavailable',cause.message);
              return error(503,'start_storage_unavailable');
            }
            let eligibilitySame=true,checkFailed=false;
            // A logout can complete on another DB connection while the paid
            // start is being stored without changing its controller or roster.
            // Recheck on the asynchronous path only, before publishing countdown.
            if(!draining&&crossedIO&&sameRoster()){
              try{
                const refreshed=await checkEligibility();
                eligibilitySame=ready.every(({q})=>(refreshed.get(q.id)??null)===(checked.get(q.id)??null));
              }catch(cause){checkFailed=true;console.error('Timed match eligibility unavailable',cause.message);}
            }
            if(draining||!sameRoster()||!eligibilitySame||checkFailed){
              try{
                const aborted=await matchAccounts.abortStart(persisted);
                if(aborted===false||aborted===0||aborted===0n){
                  if(draining)throw Error('abort_not_confirmed');
                  unconfirmedStarts++;
                }
                persisted=null;
              }
              catch(cause){
                unconfirmedStarts++;
                console.error('Timed match start abort unavailable',cause.message);
                return error(503,'start_storage_unavailable');
              }
              if(draining)return error(503,'server_draining');
              return checkFailed?error(503,'start_storage_unavailable'):error(409,'roster_changed');
            }
          }
          publishRound(room,start);
          room.match=id?{id,seats,durable:Boolean(persisted)}:null;
          return json(200,{ok:true,round:roundView(room)});
        }finally{room.starting=false;checkDrain();}
      }
      if(room.round&&(m[2]==='respawn'||room.round.phase!=='active'||!p.alive))return error(409,'round_action_unavailable');
      if(m[2]==='respawn'){
        if(p.alive)return error(409,'already_alive');
        if(Date.now()-(p.lastSpawn??0)<750)return error(429,'respawn_rate');
        p.lastSpawn=Date.now();p.seen=Date.now();
        if(!respawn(room,p))return error(409,'no_spawn');
        return json(200,{ok:true});
      }
      if(!req.headers['content-type']?.startsWith('application/json'))return error(415,'json_required');
      const link=p.link;
      const next=await body(req);
      if(!link||p.link!==link||link.response.destroyed||link.heartbeat.expired(performance.now()))return error(409,'stream_required');
      if(rooms.get(room.code)!==room||room.players.get(p.id)!==p||!p.alive||
        (room.round&&room.round.phase!=='active'))return error(409,'round_action_unavailable');
      const result=applyInput(p,next);
      if(result==='invalid')return error(400,'invalid_input');
      if(result==='limited')return error(429,'input_rate');
      return json(200,{ok:true,seq:p.seq});
    }catch(e){if(typeof e==='number')return error(e,e===503?'room_password_busy':'bad_request');console.error(e);return error(500,'internal_error')}
  });
  function settle(room,now){
    const pending=room.pendingFinal;
    if(!pending||pending.running||now<pending.retryAt)return;
    const succeeded=()=>{room.pendingFinal=null;room.finalViewPending=true;};
    const failed=error=>{
      pending.running=false;pending.retryAt=Date.now()+5000;
      if(pending.attempts++===0)console.error('Timed match receipt delayed',error.message);
    };
    try{
      pending.running=true;
      const result=matchAccounts.record(pending.payload,{durable:pending.durable});
      if(result&&typeof result.then==='function')Promise.resolve(result).then(succeeded,failed);
      else succeeded();
    }catch(error){failed(error);}
  }
  const ring=ownedPersistentTimingDiagnostics(ownedStageConfig)?makeOwnedTimingRing():null;
  const startMeasure=ring?performance.now():0;
  let previousBeat=startMeasure;
  const us=n=>Math.max(0,Math.round(n*1000));
  if(ring){
    ownedTimings.set(server,limit=>{
      const address=server.listening?server.address():null;
      return address?.address==='127.0.0.1'?ring.take(limit):null;
    });
    server.once('close',()=>ownedTimings.delete(server));
  }
  const timer=setInterval(()=>{
    const now=Date.now(),beatAt=performance.now();
    let simMs=0,buildMs=0,writeMs=0,activeRooms=0,activeStreams=0;
    for(const [code,room] of rooms){
      for(const p of room.players.values()){
        const link=p.link;
        if(!link||link.response.destroyed)continue;
        if(link.heartbeat.expired(beatAt)){
          // Cut a silent half-open connection before stepping physics this tick.
          p.boost=false;link.response.destroy();continue;
        }
        if(streamCanAccept(link.response)){
          const proof=link.heartbeat.issue(beatAt);
          if(proof)link.response.write('event: heartbeat\ndata: '+JSON.stringify({proof})+'\n\n');
        }
      }
      const lease=room.quick&&room.round.phase==='waiting'?quickLeaseMs:sessionMs;
      for(const p of room.players.values())if(!p.streams.size&&now-(p.disconnectedAt??p.seen)>=lease)expirePlayer(room,p);
      settle(room,now);
      // Expired sessions must not delete an active match before its final is recorded.
      const inProgress=['countdown','active'].includes(room.round?.phase);
      if(!inProgress&&!room.starting&&!room.pendingFinal&&!room.players.size&&(room.quick||now-room.touched>emptyMs)){rooms.delete(code);continue;}
      if(room.players.size)room.touched=now;
      const before=room.round?.phase;
      // A response may already be destroyed or stale when its close event
      // has not yet removed it from the seat's stream set.
      // A replacement stream starts its own uninterrupted, monotonic wait.
      // Quick stays a guest mode: no match id, ledger or account history.
      if(quickBotFillMs>0&&room.quick&&before==='waiting'){
        const solo=room.players.size===1?room.players.values().next().value:null;
        if(!draining&&solo&&!room.bots.size&&streamLinkLive(solo,beatAt)){
          if(room.quickSoloLink!==solo.link){
            room.quickSoloLink=solo.link;room.quickSoloSince=beatAt;
          }
          if(beatAt-room.quickSoloSince>=quickBotFillMs){
            room.quickSoloSince=null;room.quickSoloLink=null;
            const bot=addQuickBot(room);
            if(bot&&startRound(room,solo)!=='ok'){
              room.bots.delete(bot.id);room.quickBot=false;
            }
          }
        }else{room.quickSoloSince=null;room.quickSoloLink=null;}
      }
      if(!draining&&room.quick&&before==='waiting'&&room.players.size===2&&
        [...room.players.values()].every(p=>streamLinkLive(p,beatAt))){
        startRound(room,room.players.values().next().value);
      }
      const watching=[...room.players.values()].some(p=>p.streams.size);
      // A timed match keeps running if all participants temporarily lose connection.
      const unobservedSandbox=!room.round&&[...room.players.values()].some(p=>p.alive);
      if(!watching&&!unobservedSandbox&&before!=='countdown'&&before!=='active'){
        room.finalViewPending=false;continue;
      }
      const simStart=ring?performance.now():0;
      tickRound(room,()=>step(room,1/25,now));
      if(ring){
        simMs+=performance.now()-simStart;
        if(before==='active'){
          activeRooms++;
          for(const player of room.players.values())if(player.streams.size>0)activeStreams++;
        }
      }
      if(room.match&&before!=='finished'&&room.round.phase==='finished'){
        const {id,seats,durable}=room.match;room.match=null;
        const {ranking,cause}=room.round;
        // Finalize from the simulation transition, even with no open streams.
        const rewardPolicy=matchAccounts.rewardPolicy;
        const payload={matchId:id,arena:room.arena,cause,
          ...(rewardPolicy?{rewardPolicy,finishedAt:now}:{}),ranking,awards:ranking.flatMap(row=>
          seats.has(row.id)?[{userId:seats.get(row.id),coins:10,seat:row.id}]:[])};
        room.pendingFinal={payload,durable,retryAt:now,attempts:0};
        settle(room,now);
      }
      if(before!=='finished'&&room.round?.phase==='finished'){
        for(const participant of room.players.values())
          if(participant.leaveAfterRound)room.players.delete(participant.id);
      }
      if(!watching){room.finalViewPending=false;continue;}
      // During drain flush the canonical snapshot on the first tick after
      // receipt persistence, rather than delaying it as an idle result.
      if(!(draining&&room.finalViewPending)&&(before==='waiting'||before==='finished')&&
        before===room.round.phase&&now-(room.lastBroadcast??0)<220)continue;
      room.lastBroadcast=now;
      const finalRound=room.round?.phase==='finished'&&!room.pendingFinal?room.round.number:null;
      const waitForFinal=room.finalViewPending&&finalRound!==null;
      let deferredFinal=false;
      const recipients=[];
      for(const p of room.players.values())for(const s of p.streams){
        if(waitForFinal&&offeredFinals.get(s)===finalRound)continue;
        if(streamCanAccept(s))recipients.push(s);
        else if(waitForFinal&&!s.destroyed&&!s.writableEnded)deferredFinal=true;
      }
      if(recipients.length){
        const buildStart=ring?performance.now():0;
        const frame=gameView(room);
        const lineFor=labAssets?makeSnapshotLines(frame):null;
        const line=lineFor?null:'event: snapshot\ndata: '+JSON.stringify(frame)+'\n\n';
        const writeStart=ring?performance.now():0;
        if(ring)buildMs+=writeStart-buildStart;
        for(const s of recipients){
          s.write(lineFor?lineFor(compactStreams.get(s)):line);
          if(waitForFinal)offeredFinals.set(s,finalRound);
        }
        if(ring)writeMs+=performance.now()-writeStart;
      }
      // A paid final is already durable. During graceful drain, keep the
      // delivery opportunity while a live stream can still recover. The
      // existing heartbeat expiry and drain deadline bound the wait.
      room.finalViewPending=deferredFinal;
    }
    for(const [src,r] of joinLimits)if(now-r.at>120000)joinLimits.delete(src);
    quickAdmissions.prune(now);
    checkDrain();
    if(ring){
      ring.record([us(beatAt-startMeasure),us(beatAt-previousBeat-40),us(performance.now()-beatAt),us(simMs),us(buildMs),us(writeMs),activeRooms,activeStreams]);
      previousBeat=beatAt;
    }
  },40);
  timer.unref();
  function knownAuthorityAvailable(){
    if(readinessAuthorityAvailable===undefined)return true;
    try{
      const value=readinessAuthorityAvailable();
      if(value===true)return true;
      // Do not wait on I/O even if a fixture accidentally supplies a Promise.
      // Consume any rejection without exposing its contents.
      if(value)void Promise.resolve(value).catch(()=>{});
    }catch{}
    return false;
  }
  function drainCounts(){
    const counts={active:0,preparing:0,settling:0,unconfirmedStarts};
    for(const room of rooms.values()){
      if(room.round?.phase==='countdown'||room.round?.phase==='active')counts.active++;
      if(room.starting)counts.preparing++;
      if(room.pendingFinal||room.finalViewPending)counts.settling++;
    }
    return counts;
  }
  if((privateRoundDiagnostics===true&&!secureResumeCookies)||ownedPersistentOpsDiagnostics(ownedStageConfig)){
    ownedRoundDiagnostics.set(server,()=>{
      const address=server.listening?server.address():null;
      if(!address||typeof address!=='object'||address.address!=='127.0.0.1')return null;
      return Object.freeze({phase:stopping?'stopping':draining?'draining':'serving',
        acceptingAdmissions:!stopping&&!draining,...drainCounts()});
    });
    server.once('close',()=>ownedRoundDiagnostics.delete(server));
  }
  function finishDrain(status,counts){
    if(!draining||draining.done)return;
    draining.done=true;draining.status=status;clearTimeout(draining.timer);
    draining.resolve({status,...(counts??drainCounts())});
  }
  function checkDrain(){
    if(!draining||draining.done)return;
    const counts=drainCounts();
    if(!counts.active&&!counts.preparing&&!counts.settling)
      finishDrain(counts.unconfirmedStarts?'needs_recovery':'drained',counts);
  }
  // Internal, one-way opt-in. The host chooses how to wait and stop; no
  // public admin action, account freeze, signal handler or rollback here.
  server.beginDrain=({timeoutMs=90000}={})=>{
    if(draining)return draining.result;
    if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>90000)
      throw RangeError('invalid_drain_timeout');
    let resolve;
    const result=new Promise(done=>{resolve=done;});
    draining={result,resolve,timer:setTimeout(()=>finishDrain('deadline'),timeoutMs),done:false};
    if(stopping)finishDrain('stopped');else checkDrain();
    return result;
  };
  function flushSubscribedFinals(){
    const affected=new Map(),finals=new Set();
    for(const room of rooms.values()){
      if(room.round?.phase!=='finished'||room.pendingFinal||room.finalViewPending)continue;
      for(const player of room.players.values())for(const response of player.streams)if(!response.destroyed){
        const socket=response.socket;
        if(!socket||socket.destroyed)continue;
        if(!affected.has(socket))affected.set(socket,new Set());
        affected.get(socket).add(response);finals.add(response);
      }
    }
    for(const response of resStreams)if(!finals.has(response))response.destroy();
    if(!affected.size)return Promise.resolve();
    return new Promise(resolve=>{
      const clean=[];
      const finish=()=>{clearTimeout(deadline);for(const detach of clean)detach();resolve();};
      const deadline=setTimeout(finish,finalFlushMs);
      let waiting=affected.size;
      for(const [socket,responses] of affected){
        const closed=()=>{if(--waiting===0)finish();};
        socket.once('close',closed);clean.push(()=>socket.off('close',closed));
        for(const response of [...responses]){
          function flushed(){
            responses.delete(response);
            // 'finish' says Node has handed off the last frames, not that
            // the client displayed or acknowledged them. Close gracefully.
            if(!responses.size&&!socket.destroyed)socket.end();
          }
          if(response.writableFinished){flushed();continue;}
          response.once('finish',flushed);clean.push(()=>response.off('finish',flushed));
          if(!response.writableEnded)response.end();
        }
      }
    });
  }
  let shuttingDown;
  server.stop=({flushFinals=false}={})=>shuttingDown??=(async()=>{
    const graceful=flushFinals===true&&draining?.status==='drained';
    stopping=true;finishDrain('stopped');
    clearInterval(timer);
    // Stop taking new sockets first. Idle connections may finish normally,
    // but no subscriber or incomplete TLS handshake can extend the cap.
    const closed=server.listening?new Promise(r=>server.close(r)):Promise.resolve();
    try{if(graceful)await flushSubscribedFinals();}
    finally{
      for(const stream of resStreams)stream.destroy();
      server.closeAllConnections();
      for(const socket of tlsSockets)socket.destroy();
      await closed;
    }
  })();
  return server;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||3000);
  const server=makeServer();server.listen(port,host,()=>console.log('Snake Alpha: http://'+host+':'+server.address().port));
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>server.stop());
}
