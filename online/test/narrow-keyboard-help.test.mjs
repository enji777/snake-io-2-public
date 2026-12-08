import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const css=readFileSync(new URL('../public/style.css',import.meta.url),'utf8');
const markup=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');

test('narrow portrait keeps its compact arena without replacing keyboard help by touch help',()=>{
 const portrait=[...css.matchAll(/^@media \(max-width:720px\) and \(orientation:portrait\)\{([\s\S]*?)^\}/gm)];
 assert.ok(portrait.some(([,body])=>/\.arena canvas\{height:clamp/.test(body)));
 assert.ok(portrait.some(([,body])=>/\.help\{margin:6px/.test(body)));
 for(const [,body] of portrait)assert.doesNotMatch(body,/\.(?:desktop|touch)-help\b/);
 assert.match(css,/^\.touch-help\{display:none\}$/m);
});

test('touch-only and hybrid input help follows capability, not viewport width',()=>{
 const touch='@media (hover:none) and (pointer:coarse){.desktop-help{display:none}.touch-help{display:inline}}';
 const hybrid='@media (any-pointer:coarse) and (any-pointer:fine){.desktop-help,.touch-help{display:block}}';
 const fineDefault=css.indexOf('.touch-help{display:none}');
 assert.ok(fineDefault>=0 && css.indexOf(touch)>fineDefault);
 assert.ok(css.indexOf(hybrid)>css.indexOf(touch));
 assert.equal([...css.matchAll(/\.desktop-help\{display:none\}/g)].length,1);
});

test('the keyboard-focusable board still references both accurate control hints',()=>{
 assert.match(markup,/<canvas\b[^>]*\baria-describedby="arena-controls"[^>]*\btabindex="0"[^>]*>/);
 assert.match(markup,/<p\b[^>]*\bid="arena-controls"[^>]*>\s*<span class="touch-help">[^<]*«Рывок»[^<]*<\/span>\s*<span class="desktop-help">[^<]*WASD[^<]*пробел[^<]*<\/span>/);
});
