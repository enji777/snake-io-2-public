"""Loopback real browser: a parked leaderboard read cannot block its replacement."""
import os
from pathlib import Path
import subprocess
import sys
from playwright.sync_api import expect, sync_playwright

root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]
fixture = """import {makePublicBeta} from './deploy/public-beta.mjs';
const s=makePublicBeta({secure:false});
s.listen(0,'127.0.0.1',()=>console.log(s.address().port));"""
# Keep the suspended read unresolved even after abort, so the assertions
# cover implementations or intermediaries that deliver a late reply.
inject = """() => {
  const real=window.fetch.bind(window);
  const now=Date.now.bind(Date);
  window.boardReads=[];
  window.boardHidden=false;
  window.boardAge=0;
  Date.now=()=>now()+window.boardAge;
  Object.defineProperty(document,'hidden',{get:()=>window.boardHidden,configurable:true});
  window.fetch=(url,options)=>{
    if(!String(url).startsWith('/api/account/leaderboard?'))return real(url,options);
    return new Promise(resolve=>window.boardReads.push({signal:options.signal,resolve}));
  };
  window.boardReply=(index,name)=>{
    const payload={period:'week',rows:[{place:1,name,wins:1,best:5,matches:1}]};
    window.boardReads[index].resolve(new Response(JSON.stringify(payload),{status:200}));
  };
  window.boardVisibility=hidden=>{
    window.boardHidden=hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  };
}"""
with subprocess.Popen(['node','--input-type=module','-e',fixture],cwd=root,text=True,stdout=subprocess.PIPE) as proc:
    try:
        origin='http://127.0.0.1:'+str(int(proc.stdout.readline()))
        with sync_playwright() as pw:
            for engine,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
                with getattr(pw,engine).launch(executable_path=os.environ[key]) as browser:
                    p=browser.new_page(viewport={'width':width,'height':650},is_mobile=True,has_touch=True)
                    p.add_init_script('('+inject+')()')
                    p.goto(origin+'/leaderboard')
                    p.wait_for_function('boardReads.length===1')
                    p.evaluate("boardReply(0,'Initial Pilot')")
                    rows=p.locator('#rows')
                    expect(rows).to_contain_text('Initial Pilot')
                    p.evaluate('boardAge=16000;boardVisibility(false)')
                    p.wait_for_function('boardReads.length===2')
                    expect(rows).to_have_attribute('aria-busy','true')
                    p.evaluate("boardVisibility(true);boardVisibility(false);window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
                    assert p.evaluate('boardReads.length')==3, 'a suspended GET blocked foreground revalidation'
                    assert p.evaluate('boardReads[1].signal.aborted'), 'the parked read was not retired'
                    expect(rows).to_contain_text('Initial Pilot')
                    p.evaluate("boardReply(2,'New Pilot')")
                    expect(rows).to_contain_text('New Pilot')
                    p.evaluate("boardReply(1,'Old Pilot')")
                    p.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
                    expect(rows).to_contain_text('New Pilot')
                    expect(p.locator('#leaderboard-retry')).to_be_hidden()
                    expect(rows).not_to_have_attribute('aria-busy','true')
                    print(engine,width,'one fresh read, previous response ignored')
    finally:
        proc.terminate()
