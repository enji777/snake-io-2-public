import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const js=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const range=js.slice(js.indexOf('function headNearView('),js.indexOf('function drawSnakeFront('));
const near=runInNewContext(range+'\nheadNearView');
test('head culling preserves every edge margin, including a long sideways boost wake',()=>{
 const view={x:83.25,y:59.5,width:450,height:510};
 for(const [x,y] of [[43.25,200],[573.25,200],[200,19.5],[200,609.5],[200,200]])assert.equal(near(x,y,view),true);
 for(const [x,y] of [[43.24,200],[573.26,200],[200,19.49],[200,609.51]])assert.equal(near(x,y,view),false);
});
test('full-world viewport keeps all valid heads, including corners',()=>{
 const view={x:0,y:0,width:1024,height:704};
 for(const [x,y] of [[0,0],[0,704],[1024,0],[1024,704]])assert.equal(near(x,y,view),true);
});
