"""One real signed native room, eight full-length snakes, two wire formats."""
import json
import os
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import re
import importlib.util
spec=importlib.util.spec_from_file_location('wire_runner',Path(__file__).with_name('run.py'))
wire=importlib.util.module_from_spec(spec);spec.loader.exec_module(wire)
account_fixture,browser_page,notice_wallet,COMPACT=wire.account_fixture,wire.browser_page,wire.notice_wallet,wire.COMPACT

def view(p):
    # Decode and hash in the isolated browser. Do not copy bodies or IDs out.
    return p.evaluate("""async ()=>{
      const {decodeSnapshot}=await import('/snapshot-wire-v3.js');
      const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
      const hash=async frame=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
       new TextEncoder().encode(JSON.stringify(canonical(frame)))))).map(b=>b.toString(16).padStart(2,'0')).join('');
      const x=wireFixture(), streams=[];
      for(const {offer,sameBearer,samePath,status,frames} of x.streams){
       const rows=[];
       for(const row of frames){
        const f=decodeSnapshot(row.frame), r=f.round;
        rows.push({tick:f.tick,active:r.phase==='active',final:r.phase==='finished' ? await hash(r):null,
         long:f.players.length===8&&f.players.every(p=>p.alive&&p.body.length===108),
         hash:await hash(f),packed:row.frame.wire==='deltas8-v3',bytes:row.bytes});
       }
       streams.push({offer,sameBearer,samePath,status,rows});
      }
      return {streams,capped:x.capped,changed:x.changed,resumes:x.resumes,admissions:x.admissions};
    }""")

def run(browser,arena):
    with account_fixture('eight') as (cfg,audit):
        players=[browser_page(browser,cfg,390 if i==0 else 1280,'Eight_'+str(i),i%2==0,i==0) for i in range(8)]
        host=players[0]
        host.locator('[name=arena]').select_option(arena)
        host.locator('#submit').click()
        expect(host.locator('#room-code')).to_have_text(re.compile(r'^[A-Z2-9]{6}$'))
        room=host.locator('#room-code').inner_text()
        for p in players[1:]:
            p.locator('#friend-code').fill(room);p.locator('#submit').click()
            expect(p.locator('#room-code')).to_have_text(room)
            expect(p.locator('#status')).to_have_text('В сети')
        expect(host.locator('#waiting-roster-list li')).to_have_count(8, timeout=10000)
        expect(host.locator('#waiting-roster-list .waiting-roster-link')).to_have_count(0, timeout=10000)
        with host.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
            host.locator('#round-start').click()
        assert reply.value.status==200, f'start response {reply.value.status}'
        last=players[2]
        last.wait_for_function('()=>wireFixture().streams[0]?.taggedActive>=30',timeout=9000)
        remembered=last.evaluate("sessionStorage.getItem('snake.resume.v1')")
        assert remembered
        before_reload=view(last)
        last.reload(wait_until='domcontentloaded')
        expect(last.locator('#room-code')).to_have_text(room,timeout=9000)
        assert last.evaluate("sessionStorage.getItem('snake.resume.v1')")==remembered
        last.wait_for_function('()=>wireFixture().resumes===1&&wireFixture().streams[0]?.taggedActive>25',timeout=8000)
        wire.input_after_fallback(host)
        last.locator('#board').focus()
        last.keyboard.press('ArrowUp')
        last.wait_for_function("""async()=>{
          const id=JSON.parse(sessionStorage.getItem('snake.resume.v1')).id;
          const state=wireFixture(),req=state.inputs.find(x=>x.status===200);
          if(!req)return false;
          const {decodeSnapshot}=await import('/snapshot-wire-v3.js');
          return state.streams.at(-1)?.frames.some(r=>decodeSnapshot(r.frame).players.find(p=>p.id===id)?.ack>=req.sequence);
        }""",timeout=4500)
        for p in players:expect(p.locator('#round-results li')).to_have_count(8,timeout=19000)
        ui=lambda p:[r.replace(' (ты)','') for r in p.locator('#round-results li').all_text_contents()]
        assert all(ui(p)==ui(host) for p in players)
        for p in players:p.wait_for_function('()=>wireFixture().streams.at(-1)?.frames.some(o=>o.frame.round.phase==="finished")')
        actual=[view(p) for p in players]
        assert all(not x['capped'] for x in actual)
        assert len({s['rows'][-1]['final'] for a in actual for s in a['streams'][-1:]})==1
        assert actual[0]['changed']==1 and actual[0]['resumes']==0 and actual[0]['admissions']==1
        assert [x['offer'] for x in actual[0]['streams']]==[COMPACT,None]
        assert all(x['sameBearer'] and x['samePath'] for x in actual[0]['streams'])
        assert actual[2]['resumes']==1 and actual[2]['admissions']==0
        assert before_reload['streams'][0]['offer']==actual[2]['streams'][0]['offer']==COMPACT
        def dense(x,s=-1):
            return {r['tick']:r for r in x['streams'][s]['rows'] if r['active'] and r['long']}
        legacy,compact=dense(actual[1]),dense(actual[4])
        pairs=sorted(legacy.keys()&compact.keys())
        assert len(pairs)>=120
        assert all(legacy[t]['hash']==compact[t]['hash'] and not legacy[t]['packed'] and compact[t]['packed'] for t in pairs)
        totals=[sum(row[t]['bytes'] for t in pairs) for row in (legacy,compact)]
        for idx in (0,2):
            rows=dense(actual[idx])
            appear=rows.keys()&legacy.keys()
            assert len(appear)>25 and all(rows[t]['hash']==legacy[t]['hash'] for t in appear)
        # New cross-feature witness for today's exact runtime: both wire types
        # must preserve the rendered final when the host drops after finishing.
        original_final=ui(host)
        original_seat=host.evaluate("sessionStorage.getItem('snake.resume.v1')")
        assert original_seat
        host.goto(cfg['origin']+'/health',wait_until='domcontentloaded')
        for watcher in (players[1],players[4]): # stable JSON and V3 clients
            expect(watcher.locator('#result-replay')).to_contain_text('У хозяина пропала связь')
            assert ui(watcher)==original_final
        wire.document_path(host,cfg,wire.PAGE)
        expect(host.locator('#round-results li')).to_have_count(8,timeout=9000)
        assert host.evaluate("sessionStorage.getItem('snake.resume.v1')")==original_seat
        for watcher in (players[1],players[4]):
            expect(watcher.locator('#result-replay')).to_have_text('Следующий раунд запускает хозяин комнаты.')
            assert ui(watcher)==original_final==ui(host)
        for i in range(0,8,2):notice_wallet(players[i],players[i+1],110,1)
        for p in players:p.context.close()
    assert audit['balances']==[110]*8 and audit['ledger']==8 and audit['finals']==1,audit
    assert audit['long']['lastBodies']==864 and audit['long']['steps']>=120,audit
    return {'arena':arena,'seats':8,'actualLongSteps':audit['long']['steps'],'segmentsEach':108,'matchedDenseTicks':len(pairs),
            'legacySseBytes':totals[0],'compactSseBytes':totals[1],'savingPct':round(100*(1-totals[1]/totals[0]),2),
            'sameSeatAfterFallbackAndReload':True,'acceptedInputAfterEachRecovery':True,'oneReceiptEightAwards':True,'equalFinal':True,'postFinalHostGapBothWireTypes':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']) as browser:
        print(json.dumps({'chromium':browser.version,'runs':[run(browser,a) for a in ('night','ice')]}),flush=True)
