import test from 'node:test';
import assert from 'node:assert/strict';
import {botTurn} from '../bots.mjs';
const world={width:1024,height:704};
const p={id:'bot-1',x:300,y:300,heading:0,spin:0};
test('bot steering picks reachable food in a stable scenario',()=>{
 for(const arena of ['night','ice'])assert.equal(botTurn(p,[{x:420,y:300}],[],world,arena),0);
});
test('bot steering avoids the wall instead of heading straight for edge food',()=>{
 const bot={...p,x:986};const aim=botTurn(bot,[{x:1000,y:300}],[],world,'night');
 assert.ok(Math.abs(aim)>1.05);
});
