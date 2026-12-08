import test from 'node:test';
import assert from 'node:assert/strict';
import {makeLinkQuality} from '../public/recovery.js';

test('typical 200–260 ms input-to-ACK elapsed time and isolated peaks stay quiet',()=>{
  const link=makeLinkQuality();
  for(const [i,value] of [200,260,240,370,230,248,320,255,220,260].entries())
    assert.equal(link.observe(value,i*280),false);
  assert.equal(link.high(3000),false);
});

test('three spaced high readings enter at 300 ms; burst counts do not enter early',()=>{
  const link=makeLinkQuality();
  for(const t of [0,40,160,249,250,251,499])assert.equal(link.observe(300,t),false);
  assert.equal(link.observe(300,500),true);
  assert.equal(link.high(500),true);
});

test('midband jitter occupies spaced slots, without blocking three of five',()=>{
  const link=makeLinkQuality();
  for(const [t,ms] of [[0,300],[250,280],[500,301],[750,299]])
    assert.equal(link.observe(ms,t),false);
  assert.equal(link.observe(310,1000),true);
  for(const [t,ms] of [[1250,240],[1500,246],[1750,238],[2000,280]])
    assert.equal(link.observe(ms,t),true);
  assert.equal(link.observe(245,2250),false);
});

test('the sixth slot cannot combine with its aged-out first kind, in either direction',()=>{
  const link=makeLinkQuality();
  for(const [i,ms] of [305,260,310,280,299,302].entries())
    assert.equal(link.observe(ms,i*250),false);
  assert.equal(link.observe(300,1500),true);
  for(const [i,ms] of [245,261,240,280,280,244].entries())
    assert.equal(link.observe(ms,1750+i*250),true);
  assert.equal(link.observe(240,3250),false);
});

test('a strong contradiction clears pending evidence even within the spacing interval',()=>{
  const link=makeLinkQuality();
  for(const [t,ms] of [[0,300],[250,310],[300,245],[500,301],[750,302]])
    assert.equal(link.observe(ms,t),false);
  assert.equal(link.observe(301,1000),true);
  for(const [t,ms] of [[1250,242],[1500,245],[1550,300],[1750,240],[2000,241]])
    assert.equal(link.observe(ms,t),true);
  assert.equal(link.observe(239,2250),false);
});

test('qualifying samples use a rolling inclusive four-second window',()=>{
  const link=makeLinkQuality();
  assert.equal(link.observe(410,0),false);
  assert.equal(link.observe(320,2000),false);
  assert.equal(link.observe(330,4001),false);
  assert.equal(link.observe(340,6000),true);
});

test('recovery also needs spaced qualifying samples, not a same-tick burst',()=>{
  const link=makeLinkQuality();
  for(const t of [0,250,500])link.observe(320,t);
  for(const t of [750,800,999,1000,1001,1249])assert.equal(link.observe(245,t),true);
  assert.equal(link.observe(245,1250),false);
});

test('warning expires at five seconds without a fresh measurement and starts unconfirmed',()=>{
  const link=makeLinkQuality();
  for(const t of [0,250,500])link.observe(320,t);
  assert.equal(link.observe(270,1000),true); // a fresh but inconclusive measurement
  assert.equal(link.high(5999),true);
  assert.equal(link.high(6000),false);
  assert.equal(link.observe(320,6000),false);
  assert.equal(link.observe(320,6250),false);
  assert.equal(link.observe(320,6500),true);
  // Even without a high() poll, observation after an idle gap expires the
  // previous warning before starting a new confirmation sequence.
  assert.equal(link.observe(320,11500),false);
});

test('stale timestamps, duplicates and malformed observations do not count or renew a badge',()=>{
  const link=makeLinkQuality();
  assert.equal(link.high(0),false);
  assert.equal(link.observe(310,0),false);
  for(const [ms,ts] of [[320,0],[320,-10],[320,Infinity],[NaN,500],[Infinity,750],[-2,900],['320',1000]])
    assert.equal(link.observe(ms,ts),false);
  assert.equal(link.observe(320,250),false);
  assert.equal(link.high(400),false);
  assert.equal(link.observe(200,300),false);
  assert.equal(link.observe(320,500),true);
  assert.equal(link.observe(200,500),true);
  assert.equal(link.observe(200,499),true);
  assert.equal(link.high(5500),false);
  assert.equal(link.high(5100),false);
});

test('reset clears warning, pending samples and clock for a new session',()=>{
  const link=makeLinkQuality();
  for(const t of [9500,9750,10000])link.observe(320,t);
  assert.equal(link.high(10100),true);
  assert.equal(link.reset(),false);
  assert.equal(link.observe(320,0),false);
  assert.equal(link.observe(320,250),false);
  link.reset();
  assert.equal(link.observe(320,500),false);
  assert.equal(link.observe(320,750),false);
  assert.equal(link.observe(320,1000),true);
});
