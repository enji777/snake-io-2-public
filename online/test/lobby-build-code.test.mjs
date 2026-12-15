import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {renderLobbyHelp} from '../lobby-help.mjs';
import {makeGamePage} from '../../unified/page.mjs';

const template=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const code=html=>String(html).match(/id="lobby-build-code">Код интерфейса: <code>([a-f0-9]{12})<\/code>/)?.[1];
test('build code is stable, includes rendered help, and distinguishes game shells',()=>{
 const first=code(renderLobbyHelp(template));
 assert.match(first,/^[a-f0-9]{12}$/);
 assert.equal(first,code(renderLobbyHelp(template)));
 assert.notEqual(first,code(renderLobbyHelp(template.replace('</main>','<p>New label</p></main>'))));
 const normal=code(makeGamePage()),testCode=code(makeGamePage({temporaryAccounts:true}));
 assert.match(normal,/^[a-f0-9]{12}$/);assert.match(testCode,/^[a-f0-9]{12}$/);
 assert.equal(new Set([first,normal,testCode]).size,3);
});

test('rendered play help matches enabled Endless markers and real Quick bot delay',()=>{
 const stock=makeGamePage({quickBotFillMs:0}).toString();
 const beta=makeGamePage({temporaryAccounts:true,publicBeta:true,gameplayV2:true,quickBotFillMs:15000}).toString();
 assert.match(stock,/<dt>Свободная арена<\/dt>/);assert.doesNotMatch(stock,/На мини-карте: магнит/);
 assert.doesNotMatch(stock,/может добавиться бот/);
 assert.match(beta,/<dt>Бесконечная арена<\/dt>/);
 assert.match(beta,/На мини-карте: магнит, ⚡ ускорение и ×2 двойная еда/);
 assert.match(beta,/Если соперника нет 15 с, может добавиться бот с пометкой/);
 const early=makeGamePage({quickBotFillMs:950}).toString();
 assert.match(early,/Если соперника нет 0,95 с, может добавиться бот/);
});

test('timed help separates final score from staying alive in both shells',()=>{
 for(const page of [renderLobbyHelp(template),makeGamePage({gameplayV2:true}).toString()]){
  assert.match(page,/<dt>На время<\/dt><dd>Места определяются по итоговому счёту, а не по тому, кто выжил\./);
  assert.match(page,/Если выбыл, твой счёт остаётся в итогах\. При равном счёте делите место\./);
 }
});
