import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

// Server-rendered, so the correct rules are visible before JS and without an
// account lookup. These strings are UI copy, not game or economy settings.
const ru=Object.freeze({
 modes:'Правила режимов',
 timed:{name:'На время',rule:'Места определяются по итоговому счёту, а не по тому, кто выжил. Если выбыл, твой счёт остаётся в итогах. При равном счёте делите место.'},
 quick:{name:'Быстрый матч 1 на 1',rule:'Раунд запустится, когда найдётся второй игрок. Побеждает тот, у кого больше еды. Без рейтинга и монет.'},
 training:{name:'Тренировка с ботами',rule:'Попробуй повороты и рывок против двух ботов. Можно тренироваться одному или играть в комнате с друзьями. Без монет.'},
 sandbox:{name:'Свободная арена',rule:'Играй без таймера. После столкновения можно вернуться на арену. Без монет и итогового места.'},
 classic:{name:'Классика',rule:'Одиночная игра. Прогресс хранится в этом браузере и не переносится в онлайн.'},
 timedDetail:'До 8 игроков, без ботов и рейтинга.',
 accountReward:'За зачётный раунд можно заработать монеты. Войди в аккаунт до входа в комнату: гостевой результат нельзя зачесть после входа.',
 guestOnly:'В этой сборке нет аккаунтов и наград.',
 version:'Версия приложения',
 app:{guest:'гостевой онлайн',unified:'единая игра',test:'закрытый тест'}
});
const escapeText=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const readVersion=url=>{
 const version=JSON.parse(readFileSync(url,'utf8')).version;
 if(typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version))
  throw new Error('Invalid application version');
 return version;
};
const guestVersion=readVersion(new URL('./package.json',import.meta.url));
// This identifies the visible stock interface (including the selected shell),
// not a deployment, its data, or optional wire/feature settings.
const visualFiles=['style.css','client.js','motion.js','visual.js','recovery.js','skins.js',
 'peer-timeline.js','audio.js','audio-events.js','training-lesson.js'].map(name=>'./public/'+name);
const shellFiles=['../unified/page.mjs','../unified/shell.css','../unified/shell.js',
 '../accounts/panel.html','../accounts/panel.js','../dist/index.html'];
function addFingerprintPart(hash,part){
 const bytes=Buffer.isBuffer(part)?part:Buffer.from(part);
 return hash.update(String(bytes.length)).update(':').update(bytes);
}
function uiSeed(files){
 const hash=createHash('sha256');
 for(const path of files)addFingerprintPart(addFingerprintPart(hash,path),readFileSync(new URL(path,import.meta.url)));
 return hash;
}
const stockSeed=uiSeed(visualFiles);
let shellSeed;

// Standalone distribution can lack the unified project's parent package.
let unifiedVersion;
const patch=(html,marker,replacement)=>{
 if(!html.includes(marker)||html.indexOf(marker)!==html.lastIndexOf(marker))throw new Error('Invalid lobby help marker');
 return html.replace(marker,()=>replacement);
};
export function renderLobbyHelp(html,flavor='guest',{gameplayV2=false,quickBotFillMs=0}={}){
 if(!Object.hasOwn(ru.app,flavor))throw new Error('Invalid lobby help flavor');
 const isGuest=flavor==='guest',hasClassic=!isGuest;
 const rewards=isGuest?ru.guestOnly:ru.accountReward;
 const botEnabled=Number.isFinite(quickBotFillMs)&&quickBotFillMs>0;
 const seconds=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3,useGrouping:false});
 const botWait=botEnabled?seconds.format(quickBotFillMs/1000):'';
 const modes=['timed','quick','training','sandbox',...(hasClassic?['classic']:[])];
 const rows=modes.map(key=>{
  let {name,rule}=ru[key];
  if(key==='sandbox'&&gameplayV2===true){
   name='Бесконечная арена';
   rule='Играй без таймера с ботами и возвращайся после столкновения. На мини-карте: магнит, ⚡ ускорение и ×2 двойная еда. Без монет и итогового места.';
  }
  if(key==='quick'){
   const bot=botEnabled?' Если соперника нет '+botWait+' с, может добавиться бот с пометкой.':'';
   rule='Раунд запустится, когда найдётся второй игрок.'+bot+
    ' Побеждает тот, у кого выше итоговый счёт. Без рейтинга и монет.';
  }
  return '<div><dt>'+escapeText(name)+'</dt><dd>'+escapeText(rule+(key==='timed'?' '+rewards:''))+'</dd></div>';
 }).join('');
 const version=escapeText(isGuest?guestVersion:
  (unifiedVersion??=readVersion(new URL('../package.json',import.meta.url))));
 const rules='<div class="lobby-rules"><h2>'+escapeText(ru.modes)+'</h2><dl>'+rows+'</dl><p id="lobby-app-version">'+
  escapeText(ru.version)+': <span>'+version+'</span> · '+escapeText(ru.app[flavor])+'</p></div>';
 const queueCopy=botEnabled?'Если за '+botWait+' с при стабильной связи не найдётся игрок, может подключиться бот. Без монет.':
  'Ищем другого игрока. Быстрые матчи без монет.';
 const withRules=patch(patch(patch(html,'<!-- lobby-mode-rules -->',rules),
  '<!-- lobby-timed-copy -->',escapeText(ru.timedDetail+' '+rewards)),
  '<!-- quick-wait-rules -->','<p id="quick-wait-rules">'+escapeText(queueCopy)+'</p>');
 const seed=isGuest?stockSeed:(shellSeed??=uiSeed([...visualFiles,...shellFiles]));
 const id=addFingerprintPart(seed.copy(),withRules).digest('hex').slice(0,12);
 return patch(withRules,'<!-- lobby-build-code -->','<p id="lobby-build-code">Код интерфейса: <code>'+id+'</code></p>');
}
