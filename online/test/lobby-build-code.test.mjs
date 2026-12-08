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
