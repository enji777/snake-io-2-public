import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRoom,addPlayer,addQuickBot,step} from '../game.mjs';
import {createRound,startRound,tickRound} from '../round.mjs';

const quickRoom=()=>{
  const room=makeRoom('QBTEST','night');
  room.quick=true;
  room.round=createRound({seconds:2,countdown:0.04});
  const p=addPlayer(room,'Игрок');
  p.alive=false;
  p.streams.add({}); // prepareRound requires a watching seat
  return {room,p};
};

test('quick: один помеченный бот попадает в состав и в итоговую таблицу',()=>{
  const {room,p}=quickRoom();
  const bot=addQuickBot(room);
  assert.ok(bot);
  assert.equal(bot.bot,true);
  assert.equal(addQuickBot(room),null,'второй бот не добавляется');
  assert.equal(startRound(room,p,12345),'ok');
  assert.ok(room.round.players.has(bot.id));
  assert.equal(room.round.players.get(bot.id).bot,true);
  for(let i=0;i<200&&room.round.phase!=='finished';i++)tickRound(room,()=>step(room,1/25));
  assert.equal(room.round.phase,'finished');
  assert.ok(room.round.ranking.some(row=>row.bot===true));
  assert.ok(room.round.ranking.some(row=>row.id===p.id));
});

test('боты не добавляются вне быстрого матча',()=>{
  const ordinary=makeRoom('QBTES2','night');
  assert.equal(addQuickBot(ordinary),null);
  const training=makeRoom('QBTES3','ice',true);
  assert.equal(addQuickBot(training),null);
});

test('без бота быстрый матч по-прежнему не берёт ботов в состав',()=>{
  const {room,p}=quickRoom();
  assert.equal(startRound(room,p,7),'ok');
  assert.equal([...room.round.players.values()].some(row=>row.bot),false);
});
