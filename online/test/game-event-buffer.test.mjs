import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
const parser=source.slice(source.indexOf('function gameEventBuffer'),source.indexOf('async function connect'));
assert.doesNotMatch(parser,/fetch\(/);
const create=runInNewContext(parser+'\ngameEventBuffer',{TextDecoder});
const data=text=>new TextEncoder().encode(text);
const snapshot='event: snapshot\ndata: {"name":"Змейка 🐍"}\n';
const welcome='event: welcome\ndata: {"id":"Seat"}\n';

test('fragmented UTF-8 names and CRLF boundaries match coalesced LF server events',()=>{
 for(const lineBreak of ['\n','\r\n','\r']){
  const content=data((welcome+'\n'+snapshot+'\n').replaceAll('\n',lineBreak));
  for(let size=1;size<=content.length;size++){
   const parser=create(),hits=[];
   for(let i=0;i<content.length;i+=size)hits.push(...parser.feed(content.subarray(i,i+size)));
   assert.deepEqual(hits,[welcome,snapshot]);
  }
 }
});

test('one coalesced network read can exceed limit when each separate event fits',()=>{
 const parser=create(80);
 const wire=data((welcome+'\n').repeat(15)+snapshot+'\n');
 assert.ok(wire.length>80);
 assert.deepEqual([...parser.feed(wire)],[...Array(15).fill(welcome),snapshot]);
});

test('pending bytes stay bounded, count bytes not characters and preserve earlier frames',()=>{
 const max=80,parser=create(max);
 const prefix=welcome+'\n';
 const payload='data: '+'я'.repeat(38);
 const frame=parser.feed(data(prefix+payload));
 assert.equal(frame.next().value,welcome);
 assert.throws(()=>frame.next(),/game_event_too_large/);
 assert.equal([...create(20).feed(data('data: { }\n\n'))].length,1);
});

test('LF and CRLF ordinary frames are safely ignored until an empty line',()=>{
 const parser=create();
 assert.deepEqual([...parser.feed(data('\r\n\r\n'+welcome.replaceAll('\n','\r\n')))],[]);
 assert.deepEqual([...parser.feed(data('\r'))],[welcome]);
 assert.deepEqual([...parser.feed(data('\n'))],[],'LF after split CR is not an extra event');
 const open=create();
 assert.deepEqual([...open.feed(data('event: snapshot\ndata: {'))],[]);
 assert.deepEqual([...create().feed(data(welcome+'\n'))],[welcome],'new stream does not inherit unterminated bytes');
});

test('exact limit includes raw UTF-8 and internal line endings, does not aggregate blank separators',()=>{
 const line='data: {"n":"й"}\r\n';
 const limit=data(line).length;
 assert.deepEqual([...create(limit).feed(data(line+'\r\n\r\n'))],[line.replace('\r','')]);
 assert.throws(()=>[...create(limit-1).feed(data(line+'\r\n'))],/game_event_too_large/);
});

test('mixed line endings in one network read do not skip a complete event',()=>{
 const parser=create();
 for(const start of ['\n','\r','\r\n']){
  const text=welcome.replaceAll('\n',start)+start+
     snapshot.replaceAll('\n','\r\n')+'\r\n';
  assert.deepEqual([...parser.feed(data(text))],[welcome,snapshot]);
 }
});
