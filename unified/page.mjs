import {readFileSync} from 'node:fs';
import {renderLobbyHelp} from '../online/lobby-help.mjs';

const accountBar=`
<section class="shell-account" aria-label="Твой профиль">
  <div class="shell-identity"><span class="shell-avatar" aria-hidden="true">S</span><div>
    <strong id="shell-player">Гость</strong>
    <span id="shell-skin">Играй сразу или войди в аккаунт</span>
  </div></div>
  <div class="shell-wallet"><span id="shell-balance" hidden></span>
    <button id="shell-account-button" type="button" data-arcade-label="Гость" class="secondary" aria-haspopup="dialog">Войти / профиль</button>
  </div>
</section>
<p id="shell-account-status" class="shell-status" role="status" aria-live="polite"></p>
<a id="shell-account-access" class="shell-access-link" href="/" aria-describedby="shell-account-status" hidden>Открыть вход по коду</a>`;

const classicEntry=`<button id="shell-classic-button" type="button" class="shell-classic-entry arcade-tile" aria-haspopup="dialog" aria-controls="shell-classic" title="Пять режимов. Прогресс сохраняется в этом браузере."><i class="arcade-tile-icon" aria-hidden="true">✦</i><span class="arcade-tile-copy"><strong>Классика</strong><small>Одиночная игра</small></span></button>`;

const rewardNote=`<p id="shell-reward-note" class="shell-reward-note">Без аккаунта тоже можно играть. Гостевые матчи — без наград.</p>`;

const dialogs=`
<dialog id="shell-profile" class="shell-dialog" aria-labelledby="shell-profile-title">
  <div class="shell-dialog-heading"><div><p>ЗМЕЙКА.IO</p><h2 id="shell-profile-title">Профиль и облики</h2></div>
    <button type="button" class="secondary" data-shell-close="shell-profile" aria-label="Закрыть профиль">К игре</button>
  </div>
  <p class="shell-profile-network-note" data-profile-network-note role="status" hidden></p>
  <iframe id="shell-profile-frame" title="Аккаунт, магазин обликов и история матчей" referrerpolicy="same-origin"></iframe>
</dialog>
<dialog id="shell-classic" class="shell-dialog shell-dialog-classic" aria-labelledby="shell-classic-title">
  <div class="shell-dialog-heading"><div><p>ОДИНОЧНАЯ ИГРА</p><h2 id="shell-classic-title">Классика</h2></div>
    <button type="button" class="secondary" data-shell-close="shell-classic" aria-label="Выйти из классики в меню">В меню</button>
  </div>
  <iframe id="shell-classic-frame" title="Классическая змейка — одиночные режимы" referrerpolicy="same-origin"></iframe>
</dialog>`;

function insertOnce(html,marker,replacement){
  if(html.indexOf(marker)<0||html.indexOf(marker)!==html.lastIndexOf(marker))throw Error('Game layout marker is missing or ambiguous: '+marker);
  return html.replace(marker,replacement);
}

export function makeGamePage({temporaryAccounts=false,leaderboard=!temporaryAccounts,publicBeta=false,gameplayV2=false,quickBotFillMs=0}={}){
  let html=renderLobbyHelp(readFileSync(new URL('../online/public/index.html',import.meta.url),'utf8'),
    temporaryAccounts&&!publicBeta?'test':'unified',{gameplayV2,quickBotFillMs});
  html=insertOnce(html,'</head>','<link rel="stylesheet" href="/shell.css"><script src="/shell.js" type="module"></script></head>');
  if(leaderboard)html=insertOnce(html,'<html lang="ru">','<html lang="ru" data-public-display-names>');
  html=insertOnce(html,'<!-- shell-leaderboard-entry -->',leaderboard?'<a href="/leaderboard">Таблица лидеров</a><a href="/progress">Прогресс и задания</a>':'');
  const warningText=(publicBeta?'Открытая бета.':'Закрытый тест.')+' Аккаунты, монеты и облики временные и сбрасываются при перезапуске.'+(publicBeta?' Это может случиться и без обновления игры.':'')+' Не используй свой обычный пароль.';
  const warning=temporaryAccounts?'<p class="shell-reward-note" id="temporary-accounts">'+
    (publicBeta?'<span class="temporary-accounts-full">'+warningText+'</span>'+
     '<span class="temporary-accounts-match">Бета · сброс онлайн-прогресса при перезапуске</span>':warningText)+'</p>':'';
  const placement=accountBar.indexOf('</section>')+'</section>'.length;
  html=insertOnce(html,'</header>',accountBar.slice(0,placement)+'</header>'+warning+accountBar.slice(placement));
  html=insertOnce(html,'<!-- shell-classic-entry -->',classicEntry);
  html=insertOnce(html,'  <p id="lobby-status"',rewardNote+'\n  <p id="lobby-status"');
  return Buffer.from(insertOnce(html,'</main>',dialogs+'\n</main>'));
}
