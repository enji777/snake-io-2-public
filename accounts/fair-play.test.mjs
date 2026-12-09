import test from 'node:test';
import assert from 'node:assert/strict';
import {seatRows,countRows,totalXp,fairTable,FAIR} from './fair-play.mjs';

const T=Date.UTC(2026,11,9,12);
const final=(time,rows,arena='night')=>({time,arena,
  ranking:rows.map(r=>({id:r.seat,nick:r.seat,score:r.score,rank:r.rank})),
  awards:rows.filter(r=>r.user).map(r=>({userId:r.user,coins:10,seat:r.seat}))});

test('соперники: аккаунты и гости',()=>{
  const rows=seatRows(final(T,[{seat:'a',user:1,score:9,rank:1},{seat:'b',user:2,score:3,rank:2},{seat:'g',score:1,rank:3}]));
  assert.deepEqual(rows.map(r=>[r.userId,r.opponents]),[[1,'a2,g'],[2,'a1,g']]);
});

test('не больше 3 побед в день над одним соперником',()=>{
  const finals=Array.from({length:6},(_,i)=>final(T+i,[{seat:'a',user:1,score:10,rank:1},{seat:'b',user:2,score:2,rank:2}]));
  assert.equal(fairTable(finals).get(1).wins,FAIR.winsPerOpponentPerDay);
  const nextDay=final(T+86_400_000,[{seat:'a',user:1,score:10,rank:1},{seat:'b',user:2,score:2,rank:2}]);
  assert.equal(fairTable([...finals,nextDay]).get(1).wins,4,'на следующий день лимит заново');
  const other=final(T+10,[{seat:'a',user:1,score:10,rank:1},{seat:'c',user:3,score:2,rank:2}]);
  assert.equal(fairTable([...finals,other]).get(1).wins,4,'другой соперник считается отдельно');
});

test('победа без еды или без соперника не засчитывается',()=>{
  const lazy=final(T,[{seat:'a',user:1,score:4,rank:1},{seat:'b',user:2,score:0,rank:2}]);
  const solo=final(T+1,[{seat:'a',user:1,score:50,rank:1}]);
  const t=fairTable([lazy,solo]).get(1);
  assert.equal(t.wins,0);assert.equal(t.best,50);assert.equal(t.matches,2);
});

test('опыт: без еды нет очков за участие, потолок 1500 в сутки',()=>{
  const idle=countRows(seatRows(final(T,[{seat:'a',user:1,score:0,rank:2},{seat:'b',user:2,score:5,rank:1}])).filter(r=>r.userId===1));
  assert.equal(totalXp(idle),0);
  const many=countRows(Array.from({length:40},(_,i)=>seatRows(final(T+i,[{seat:'a',user:1,score:60,rank:1}]))[0]));
  assert.equal(totalXp(many),FAIR.dailyXpCap);
});

test('смена фильтра арены не сбрасывает лимит побед над одним составом',()=>{
  const match=(arena,i)=>({...final(T+i,[{seat:'a',user:1,score:10,rank:1},{seat:'b',user:2,score:3,rank:2}]),arena});
  const all=[match('night',0),match('night',1),match('night',2),match('ice',3)];
  assert.equal(fairTable(all).get(1).wins,3);
  assert.deepEqual(fairTable(all,row=>row.arena==='ice').get(1),{matches:1,wins:0,best:10,food:10});
});
