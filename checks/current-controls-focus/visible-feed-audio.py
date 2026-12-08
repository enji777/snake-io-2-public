"""Actual Chromium authoritative match and trusted touch, continuous visibility with held SSE delivery and one exact snapshot replay."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

APP=(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[2]); os.environ['SNAKE_QA_APP']=str(APP)
baseline=len(sys.argv)>2 and sys.argv[2]=='baseline'
helper=APP/'checks/current-controls-focus'
sys.path.insert(0,str(helper))
from run import actor, app, join, result_list
fixture=Path(__file__).with_name('visible-feed-audio-fixture.mjs').resolve()
PROBE=r"""(() => {
 const q=window.foregroundWitness={pause:false,waiters:[],frames:[],touches:[],blocked:0,lifecycle:[],statusChanges:[],last:null,replayed:[]};
 q.audio={contexts:0,loops:[],oscillators:0,state:null};
 for(const name of ['AudioContext','webkitAudioContext']){
  const Native=window[name];
  if(typeof Native!=='function')continue;
  Object.defineProperty(window,name,{configurable:true,value:new Proxy(Native,{construct(target,args){
   const ctx=Reflect.construct(target,args);
   q.audio.contexts++;q.audio.state=ctx.state;
   ctx.addEventListener('statechange',()=>q.audio.state=ctx.state);
   const make=ctx.createBufferSource.bind(ctx),osc=ctx.createOscillator.bind(ctx);
   ctx.createBufferSource=()=>{
    const source=make(),start=source.start.bind(source),stop=source.stop.bind(source);
    source.start=(...args)=>{
     const out=start(...args);
     if(source.loop===true)q.audio.loops.push({event:'start',at:performance.now()});
     return out;
    };
    source.stop=(...args)=>{
     const out=stop(...args);
     if(source.loop===true)q.audio.loops.push({event:'stop',at:performance.now()});
     return out;
    };
    return source;
   };
   ctx.createOscillator=()=>{
    const source=osc(),start=source.start.bind(source);
    source.start=(...args)=>{const out=start(...args);q.audio.oscillators++;return out;};
    return source;
   };
   return ctx;
  }})});
 }
 for(const event of ['visibilitychange','pagehide','pageshow','offline','online']){
  (event==='visibilitychange'?document:window).addEventListener(event,()=>
   q.lifecycle.push({event,hidden:document.hidden,online:navigator.onLine}),true);
 }
 q.observeStatus=()=>new MutationObserver(()=>q.statusChanges.push({
   at:performance.now(),text:document.querySelector('#status').textContent,
   age:performance.now()-(q.frames.at(-1)?.at??0)
 })).observe(document.querySelector('#status'),{childList:true,subtree:true,characterData:true});
 q.resume=()=>{q.pause=false;for(const done of q.waiters.splice(0))done();};
 document.addEventListener('pointerdown',e=>q.touches.push({trusted:e.isTrusted,type:e.pointerType,id:e.target?.id}),true);
 const real=window.fetch;
 window.fetch=async (url,options)=>{
  const response=await real(url,options);
  if(!response.ok||typeof url!=='string'||!url.endsWith('/stream'))return response;
  const decoder=new TextDecoder(),encoder=new TextEncoder();let buffer='';
  const body=response.body.pipeThrough(new TransformStream({async transform(chunk,out){
     buffer+=decoder.decode(chunk,{stream:true});
     for(let i;(i=buffer.indexOf('\n\n'))>=0;){
      const event=buffer.slice(0,i);buffer=buffer.slice(i+2);
      if(event.startsWith('event: snapshot\ndata: ')){
       if(q.pause){
        q.blocked++;
        q.replay=()=>{
         if(!q.pause||!q.last)throw new Error('test expected a prior frame with delivery held');
         const replay=JSON.parse(q.last.slice('event: snapshot\ndata: '.length));
         q.replayed.push({tick:replay.tick,phase:replay.round?.phase,number:replay.round?.number,at:performance.now()});
         out.enqueue(encoder.encode(q.last+'\n\n'));
         return q.replayed.at(-1);
        };
        await new Promise(resolve=>q.waiters.push(resolve));
       }
       q.last=event;
       const data=JSON.parse(event.slice('event: snapshot\ndata: '.length));
       const sid=JSON.parse(sessionStorage.getItem('snake.resume.v1'))?.id;
       const own=data.players.find(row=>row.id===sid);
       if(own)q.frames.push({tick:data.tick,alive:own.alive,seq:own.ack,boost:own.boost,turn:own.turn,
                   phase:data.round?.phase??null,number:data.round?.number??null,serverClock:data.round?.leftMs??null,at:performance.now()});
      }
      out.enqueue(encoder.encode(event+'\n\n'));
     }
  }}));
  return new Response(body,{status:response.status,headers:response.headers});
 };
})()"""
CLOCK=re.compile(r'^\d+:\d\d$')
PENDING='Проверяю связь…'

def point(page,element,rx=.5,ry=.5):
    element.scroll_into_view_if_needed()
    box=element.bounding_box()
    assert box,element
    x=box['x']+box['width']*rx;y=box['y']+box['height']*ry
    assert 0<x<page.evaluate('innerWidth') and 0<y<page.evaluate('innerHeight'),(box,x,y)
    return dict(x=x,y=y,id=11)

def check(browser,origin):
    context=browser.new_context(viewport={'width':320,'height':844},has_touch=True,is_mobile=True,service_workers='block')
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    p=context.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script(PROBE); p.goto(origin+'/',wait_until='domcontentloaded')
    board,boost,clock=p.locator('#board'),p.locator('#boost'),p.locator('#round-clock')
    cd=context.new_cdp_session(p)
    def send(kind,points):cd.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
    def tap(contact):
        send('touchStart',[contact]);send('touchEnd',[])
    wire=[]
    p.on('request',lambda r:wire.append(r.post_data_json) if r.method=='POST' and r.url.endswith('/input') else None)
    try:
        with actor(browser,origin,1280) as (peer,peerops):
            code=join(p,'ForegroundGuard',touch=True)
            seat=p.evaluate("sessionStorage.getItem('snake.resume.v1')")
            assert join(peer,'ForegroundPeer',friend=code)==code
            p.wait_for_function("() => foregroundWitness.audio.state==='running'")
            assert p.evaluate("foregroundWitness.audio.loops.length")==0,'waiting room was not silent'
            assert p.evaluate("foregroundWitness.audio.contexts")==1
            expect(p.locator('#waiting-roster-list li')).to_have_count(2)
            expect(p.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0)
            with p.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
                p.locator('#round-start').tap()
            assert reply.value.status==200,reply.value.status
            expect(clock).to_have_text(CLOCK)
            expect(boost).to_be_enabled()
            p.wait_for_function("() => foregroundWitness.frames.at(-1)?.phase==='active'")
            p.wait_for_function("() => foregroundWitness.audio.loops[0]?.event==='start'",timeout=3500)
            audio_events="foregroundWitness.audio.loops.map(record=>record.event)"
            assert p.evaluate(audio_events)==['start']
            p.evaluate('foregroundWitness.observeStatus()')
            p.wait_for_function("() => performance.now()-foregroundWitness.frames.at(-1).at<100")
            life_mark=p.evaluate('foregroundWitness.lifecycle.length')
            state="""() => ({
              age:performance.now()-foregroundWitness.frames.at(-1).at,
              hidden:document.hidden,visible:document.visibilityState==='visible',online:navigator.onLine,
              badge:document.querySelector('#status').textContent,
              clock:document.querySelector('#round-clock').textContent,
              enabled:!document.querySelector('#boost').disabled,
              frames:foregroundWitness.frames.length
            })"""
            short=p.evaluate("""async ()=>{const q=foregroundWitness;q.pause=true;const initial=q.frames.length;
             await new Promise(resolve=>setTimeout(resolve,300));const result=("""+state+""")();q.resume();
             return {...result,initial};}""")
            assert short['visible'] and short['online'] and not short['hidden'],short
            assert short['age']<600 and short['frames']==short['initial'],short
            assert short['badge']=='В сети' and CLOCK.fullmatch(short['clock']) and short['enabled'],short
            p.wait_for_function("n=>foregroundWitness.frames.length>n",arg=short['frames'])
            p.wait_for_function("() => performance.now()-foregroundWitness.frames.at(-1).at<100")
            peer_start=peer.evaluate('qaControls.frame')
            start=p.evaluate("""() => {foregroundWitness.pause=true;return foregroundWitness.frames.length;}""")
            p.wait_for_function("() => foregroundWitness.blocked>1")
            p.wait_for_function("() => performance.now()-foregroundWitness.frames.at(-1).at>=630")
            held=p.evaluate(state)
            assert held['frames']==start and held['visible'] and held['online'] and not held['hidden'],held
            peer_end=peer.evaluate('qaControls.frame')
            assert peer_start['phase']==peer_end['phase']=='active', (peer_start,peer_end)
            assert peer_end['tick']>peer_start['tick'] and peer_end['leftMs']<peer_start['leftMs'],(peer_start,peer_end)
            expect(p.locator('#status')).to_have_text(PENDING)
            expect(clock).to_have_text('—')
            expect(boost).to_be_disabled()
            expect(boost).to_have_attribute('aria-pressed','false')
            assert p.evaluate("navigator.onLine && foregroundWitness.frames.at(-1).phase==='active'")
            pending_audio=p.evaluate(audio_events)
            assert pending_audio==(['start'] if baseline else ['start','stop']),pending_audio
            last=p.evaluate('foregroundWitness.frames.at(-1)')
            replay=p.evaluate('foregroundWitness.replay()')
            assert replay['tick']==last['tick'] and replay['phase']==last['phase']=='active' and replay['number']==last['number'],(last,replay)
            # Let the genuine streaming parser consume the injected duplicate
            # while the underlying fresh frame is still blocked.
            p.wait_for_timeout(85)
            expect(p.locator('#status')).to_have_text(PENDING)
            expect(clock).to_have_text('—')
            expect(boost).to_be_disabled()
            assert p.evaluate(audio_events)==pending_audio,'duplicate frame changed background playback'
            cutoff=len(wire)
            touch_mark=p.evaluate('foregroundWitness.touches.length')
            tap(point(p,board,.22,.21));tap(point(p,boost))
            p.wait_for_timeout(130)
            assert len(wire)==cutoff and p.evaluate('foregroundWitness.frames.length')==start
            assert p.evaluate("m=>foregroundWitness.touches.slice(m).some(e=>e.trusted&&e.type==='touch'&&e.id==='board')",touch_mark)
            expect(p.locator('#status')).to_have_text(PENDING)
            expect(boost).to_be_disabled()
            p.evaluate('foregroundWitness.resume()')
            p.wait_for_function('m=>foregroundWitness.frames.length>m',arg=start)
            expect(p.locator('#status')).to_have_text('В сети')
            assert p.evaluate("tick=>foregroundWitness.frames.at(-1).tick>tick",replay['tick'])
            expect(clock).to_have_text(CLOCK)
            expect(boost).to_be_enabled()
            if not baseline:
                p.wait_for_function("() => foregroundWitness.audio.loops[2]?.event==='start'",timeout=3000)
            recovered_audio=p.evaluate(audio_events)
            assert recovered_audio==(['start'] if baseline else ['start','stop','start']), recovered_audio
            assert p.evaluate('foregroundWitness.audio.contexts')==1
            prefix=code
            is_input=lambda r:r.status==200 and r.request.method=='POST' and r.url.endswith('/room/'+prefix+'/input')
            with p.expect_response(lambda r:is_input(r) and r.request.post_data_json['boost'] is False) as turn:
                tap(point(p,board,.68,.74))
            accepted_turn=turn.value.request.post_data_json['seq']
            p.wait_for_function('n=>foregroundWitness.frames.at(-1)?.seq>=n',arg=accepted_turn)
            with p.expect_response(lambda r:is_input(r) and r.request.post_data_json['boost'] is True) as boost_reply:
                send('touchStart',[point(p,boost)])
            seq=boost_reply.value.request.post_data_json['seq']
            p.wait_for_function('n=>{const f=foregroundWitness.frames.at(-1);return f?.seq>=n&&f.boost===true}',arg=seq)
            with p.expect_response(lambda r:is_input(r) and r.request.post_data_json['boost'] is False) as release:
                send('touchEnd',[])
            p.wait_for_function('n=>{const f=foregroundWitness.frames.at(-1);return f?.seq>=n&&f.boost===false}',
                                arg=release.value.request.post_data_json['seq'])
            assert p.evaluate("sessionStorage.getItem('snake.resume.v1')")==seat
            expect(p.locator('#room-code')).to_have_text(code)
            for client in (p,peer):expect(client.locator('#round-results li')).to_have_count(2,timeout=14000)
            assert result_list(p)==result_list(peer) and peerops==['room'] and not errors
            assert p.evaluate("mark=>foregroundWitness.lifecycle.slice(mark)",life_mark)==[]
            pending_ages=p.evaluate("foregroundWitness.statusChanges.filter(e=>e.text==='Проверяю связь…').map(e=>e.age)")
            assert pending_ages and all(age>=600 for age in pending_ages),pending_ages
            return dict(widths=[320,1280],continuouslyVisibleAndBrowserOnline=True,syntheticLifecycleEvents=False,
                        shortHoldAgeMs=round(short['age'],1),firstPendingAgeMs=round(pending_ages[0],1),
                        peerAdvancedTicks=peer_end['tick']-peer_start['tick'],peerClockAdvancedMs=peer_start['leftMs']-peer_end['leftMs'],
                        pausedOnlyIncomingSnapshotDelivery=True,noClockOrControlBeforeFresh=True,
                        baseline=baseline,realContextRunning=True,waitingRoomSilent=True,
                        mountedContextCount=1,playingDuringStale=baseline,
                        loopEventsAfterStale=pending_audio,loopEventsAfterFresh=recovered_audio,
                        duplicateDidNotRestartMusic=True,
                        ownDuplicateTick=replay['tick'],sameActiveRound=replay['number'],exactDuplicateDidNotReopenControl=True,
                        trustedBlockedTouchNoInput=True,trustedNewTurnAndBoostAcknowledged=True,
                        sameSeat=True,sameAuthoritativeFinal=True)
    finally:
        try:p.evaluate('foregroundWitness.resume()')
        except Exception:pass
        context.close()

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True,
                 args=['--no-proxy-server','--disable-dev-shm-usage']) as browser,app(fixture) as origin:
    print(json.dumps({'chromium':browser.version,'proof':check(browser,origin),
                'clientSha256':sha256((APP/'online/public/client.js').read_bytes()).hexdigest()}))
