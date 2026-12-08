"""QA-13: a held purchase response neither blocks the panel nor repeats a debit."""
import contextlib,json,os,re,select,subprocess
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

INJECT=r"""()=>{
 const real=fetch,q=window.shopReplyQA={mode:'',attempts:[],accepted:0,preflightHeld:0,aborted:0,observed:0};
 window.fetch=async (url,opts)=>{
  const mode=q.mode,maybeHold=(start)=>new Promise((resolve,reject)=>{
    const stop=()=>{q.aborted++;reject(opts.signal.reason);};
    if(opts?.signal?.aborted)stop();
    else opts?.signal?.addEventListener('abort',stop,{once:true});
    start?.();
  });
  const endpoint=typeof url==='string'?url.split('/').at(-1):'';
  if(endpoint==='me'&&mode==='preflight'){
   q.mode='';q.preflightHeld++;return maybeHold();
  }
  if(endpoint!=='buy'){
   const res=await real(url,opts);
   if(endpoint==='me'&&res.ok&&q.accepted)q.observed++;
   return res;
  }
  q.attempts.push(JSON.parse(opts.body).requestId);q.mode='';
  if(mode==='before')return maybeHold();
  const response=await real(url,opts);
  if(mode==='receive'&&response.ok){
   q.accepted++;
   // Server sent HTTP success after its real commit; now present headers
   // promptly but withhold the body for this view until its own timeout.
   return new Response(new ReadableStream({start(out){
    const stop=()=>{q.aborted++;out.error(opts.signal.reason);};
    if(opts?.signal?.aborted)stop();
    else opts?.signal?.addEventListener('abort',stop,{once:true});
   }}),{status:response.status,headers:response.headers});
  }
  return response;
 };
}"""

@contextlib.contextmanager
def app():
    child=subprocess.Popen(['node',str(Path(__file__).with_name('shop-reply-fixture.mjs'))],
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    def line():
        assert select.select([child.stdout],[],[],9)[0]
        return json.loads(child.stdout.readline())
    try:
        origin=line()['origin']
        assert re.fullmatch(r'http://127\.0\.0\.1:[1-9][0-9]{1,4}',origin)
        def audit():
            child.stdin.write('audit\n');child.stdin.flush();return line()
        yield origin,audit
    finally:
        if child.poll() is None:child.terminate()
        _,err=child.communicate(timeout=9)
        assert child.returncode==0,err

def panel(browser,origin,width,name):
    ctx=browser.new_context(viewport={'width':width,'height':844},service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    p=ctx.new_page()
    p.goto(origin+'/profile',wait_until='domcontentloaded')
    p.locator('#auth [name=username]').fill(name)
    p.locator('#auth [name=password]').fill('isolated QA purchase only 6-2026')
    p.locator('#auth [value=register]').click()
    expect(p.locator('#nick')).to_have_text(name)
    expect(p.locator('#balance')).to_have_text('Игровые монеты: 100')
    p.evaluate(INJECT)
    return p

def choose(p,mode):
    p.locator('button[data-item-id=mint]').click()
    p.evaluate('m=>shopReplyQA.mode=m',mode)
    p.locator('#shop-accept').click()

def check(browser,origin,audit,width):
    result={'engine':browser.version,'width':width}
    first=panel(browser,origin,width,'ShopCommit')
    try:
        choose(first,'receive')
        first.wait_for_function('()=>shopReplyQA.accepted===1',timeout=4500)
        assert audit()=={'balances':[40],'items':['mint'],'debits':[-60]}
        expect(first.locator('button[data-item-id=mint]')).to_have_text('Выбрать',timeout=9000)
        expect(first.locator('#balance')).to_have_text('Игровые монеты: 40')
        expect(first.locator('#status')).to_have_text('Облик уже в инвентаре.')
        assert first.evaluate('shopReplyQA.attempts.length===1&&shopReplyQA.aborted===1&&shopReplyQA.observed>=1')
        first.reload(wait_until='domcontentloaded')
        expect(first.locator('#balance')).to_have_text('Игровые монеты: 40')
        expect(first.locator('button[data-item-id=mint]')).to_have_text('Выбрать')
    finally:first.context.close()
    second=panel(browser,origin,width,'ShopRetry')
    try:
        choose(second,'preflight')
        expect(second.locator('#status')).to_have_text('Не удалось проверить аккаунт. Покупка не отправлена.',timeout=9000)
        assert second.evaluate('shopReplyQA.preflightHeld===1&&shopReplyQA.attempts.length===0')
        choose(second,'before')
        expect(second.locator('#status')).to_contain_text('Покупка не подтверждена.',timeout=9000)
        assert audit()=={'balances':[40,100],'items':['mint'],'debits':[-60]}
        expect(second.locator('#balance')).to_have_text('Игровые монеты: 100')
        choose(second,'')
        expect(second.locator('#balance')).to_have_text('Игровые монеты: 40')
        expect(second.locator('button[data-item-id=mint]')).to_have_text('Выбрать')
        assert second.evaluate('shopReplyQA.attempts.length===2&&shopReplyQA.attempts[0]===shopReplyQA.attempts[1]&&shopReplyQA.aborted===2')
        assert audit()=={'balances':[40,40],'items':['mint','mint'],'debits':[-60,-60]}
    finally:second.context.close()
    return result|dict(committedConfirmedWithoutReload=True,heldPreflightSentNoBuy=True,sameIdOnExplicitRetry=True,oneDebitEach=True)

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as (origin,audit):
                rows.append(check(browser,origin,audit,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
