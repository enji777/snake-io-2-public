import {mkdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';

const projectDirectory=dirname(fileURLToPath(import.meta.url));
const host='127.0.0.1';

export function localPort(value){
 if(value===undefined)return 3000;
 if(!/^\d+$/.test(value)||!Number.isInteger(Number(value))||Number(value)>65535)
  throw new Error('PORT должен быть целым числом от 0 до 65535. Удали PORT для обычного запуска.');
 return Number(value);
}

function openBrowser(url,output){
 const command=process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open';
 try{
  const child=spawn(command,[url],{shell:false,stdio:'ignore',detached:true,windowsHide:true});
  let notified=false;
  const manual=()=>{
   if(notified)return;
   notified=true;output.log('Если браузер не открылся, открой адрес игры вручную.');
  };
  child.once('error',manual);
  child.once('exit',code=>{if(code!==0)manual();});
  child.unref();
 }catch{output.log('Открой адрес игры в браузере вручную.');}
}

export async function startLocalGame({env=process.env,output=console}={}){
 if(Number(process.versions.node.split('.')[0])<24)
  throw new Error('Для игры нужен Node.js 24 или новее. Установи его с https://nodejs.org и запусти игру ещё раз.');
 const requestedPort=localPort(env.PORT);
 const localPinnedUi=env.SNAKE_LOCAL_PINNED_UI==='1';
 const localStaticGzip=env.SNAKE_LOCAL_STATIC_GZIP==='1';
 const localTournament=env.SNAKE_LOCAL_TOURNAMENT==='1';
 if(localTournament&&localPinnedUi)throw Error('Для тестового кубка запусти игру без SNAKE_LOCAL_PINNED_UI.');
 if(localStaticGzip&&localPinnedUi)throw Error('Для проверки сжатия запусти игру без SNAKE_LOCAL_PINNED_UI.');
 const clanFlag=name=>localTournament||env[name]==='1';
 const localClans=clanFlag('SNAKE_LOCAL_CLANS');
 const localClanScrimmage=clanFlag('SNAKE_LOCAL_CLAN_CHALLENGES');
 const localClanTeamPlay=clanFlag('SNAKE_LOCAL_CLAN_TEAM_PLAY');
 const localClanTeamHistory=clanFlag('SNAKE_LOCAL_CLAN_TEAM_HISTORY');
 const localClanCup=clanFlag('SNAKE_LOCAL_CLAN_CUP');
 const localClanCupConsent=clanFlag('SNAKE_LOCAL_CLAN_CUP_CONSENT');
 const localClanCupPlay=clanFlag('SNAKE_LOCAL_CLAN_CUP_PLAY');
 const localClanCupReplay=clanFlag('SNAKE_LOCAL_CLAN_CUP_REPLAY');
 const localClanCupDeadline=clanFlag('SNAKE_LOCAL_CLAN_CUP_DEADLINE');
 const localClanCupWithdraw=clanFlag('SNAKE_LOCAL_CLAN_CUP_WITHDRAW');
 const localClanCupDraft=clanFlag('SNAKE_LOCAL_CLAN_CUP_DRAFT');
 const dataName=localTournament?'data-tournament':'data';
 const dataDirectory=join(projectDirectory,dataName);
 if(localTournament)output.log('Локальный тест кубка. Отдельные тестовые аккаунты в data-tournament.');
 process.umask(0o077);
 await mkdir(dataDirectory,{recursive:true,mode:0o700});
 const {acquireLauncherSlot,publishLauncher}=await import('./local-launcher-instance.mjs');
 const slot=await acquireLauncherSlot(dataDirectory);
 if(slot.url){
  output.log('Змейка.io уже запущена: '+slot.url);
  if(localStaticGzip)output.log('Чтобы проверить сжатие, сначала останови прежний запуск и запусти игру заново.');
  if(env.SNAKE_NO_OPEN!=='1')openBrowser(slot.url,output);
  return {server:null,url:slot.url,reused:true,stop:async()=>{}};
 }
 let server,stopProof,stopping;
 const stop=()=>stopping??=(async()=>{
  process.off('SIGINT',onSignal);process.off('SIGTERM',onSignal);
  try{await stopProof?.();}
  finally{try{await server?.stop();}finally{slot.lease.close();}}
 })();
 const onSignal=()=>{
  output.log('\nОстанавливаю игру. Сохранения останутся в папке '+dataName+'.');
  void stop().catch(error=>{
   output.error('Не удалось штатно закрыть игру: '+error.message);process.exitCode=1;
  });
 };
 const listen=port=>new Promise((resolve,reject)=>{
  const ready=()=>{server.off('error',failed);resolve();};
  const failed=error=>{server.off('listening',ready);reject(error);};
  server.once('listening',ready);server.once('error',failed);
  server.listen(port,host);
 });
 try{
  const {makeUnifiedServer}=await import('./server.mjs');
  server=makeUnifiedServer({dbPath:join(dataDirectory,'snake-accounts.sqlite'),localPinnedUi,localStaticGzip,localClans,localClanScrimmage,localClanTeamPlay,localClanTeamHistory,localClanCup,localClanCupConsent,localClanCupPlay,localClanCupReplay,localClanCupDeadline,localClanCupWithdraw,localClanCupDraft,tournamentSessionCookie:localTournament});
  let usedFallback=false;
  try{await listen(requestedPort);}
  catch(error){
   if(error.code!=='EADDRINUSE'||requestedPort===0)throw error;
   output.log('Порт '+requestedPort+' занят. Выбираю свободный порт.');
   const remembered=slot.previous?.requested===requestedPort&&slot.previous.port!==requestedPort?slot.previous.port:0;
   try{await listen(remembered);}
   catch(next){if(!remembered||next.code!=='EADDRINUSE')throw next;await listen(0);}
   usedFallback=true;
  }
  const boundPort=server.address().port;
  stopProof=await publishLauncher(dataDirectory,boundPort,requestedPort);
  process.once('SIGINT',onSignal);process.once('SIGTERM',onSignal);
  const url='http://'+host+':'+boundPort+'/';
  output.log('\nЗмейка.io готова: '+url);
  if(usedFallback){
   output.log('Прогресс «Классики» в браузере привязан к прежнему адресу (порт '+requestedPort+') и не переносится на новый порт.');
   output.log('Когда прежний порт освободится, запусти на нём игру или перенеси сохранение вручную через «Копия прогресса классики». Данные аккаунта хранятся отдельно в папке '+dataName+'.');
  }
  if(localClans)output.log('Локальные кланы включены. Открой профиль, чтобы создать клан.');
  if(localClanScrimmage)output.log('Локальные вызовы кланов включены. Составы выбирают главы в профиле.');
  if(localClanTeamPlay)output.log('Локальные бои 2×2 включены. После согласования состава каждый из четырёх подтверждает готовность в главном меню.');
  if(localPinnedUi)output.log('Локальный проверочный режим: файлы интерфейса привязаны к версии.');
  if(localStaticGzip)output.log('Локальная проверка: скрипты и стили передаются с gzip.');
  output.log('Оставь это окно открытым, пока играешь. Для выхода нажми Ctrl+C.');
  if(env.SNAKE_NO_OPEN!=='1')openBrowser(url,output);
  return {server,url,stop};
 }catch(error){
  await stop();throw error;
 }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{await startLocalGame();}
 catch(error){console.error('Не удалось запустить игру: '+error.message);process.exitCode=1;}
}
