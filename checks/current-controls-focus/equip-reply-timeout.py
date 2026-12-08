"""QA-16/17: lost equip/reset replies do not lock the account panel."""
import contextlib,json,os,select,subprocess
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

INJECT=r"""()=>{
 const real=fetch,q=window.equipQA={mode:'',writes:0,committed:0,aborts:0};
 window.fetch=async (url,opts)=>{
  if(url!=='/api/account/equip')return real(url,opts);
  q.writes++;
  const mode=q.mode;q.mode='';
  const stop=(reject)=>{const abort=()=>{q.aborts++;reject(opts.signal.reason);};
    if(opts?.signal?.aborted)abort();else opts?.signal?.addEventListener('abort',abort,{once:true});};
  if(mode==='unsent')return new Promise((_,reject)=>stop(reject));
  const result=await real(url,opts);
  if(mode==='committed'&&result.ok){
    q.committed++;
    return new Response(new ReadableStream({start(out){stop(error=>out.error(error));}}),
      {status:result.status,headers:result.headers});
  }
  return result;
 };
}"""

@contextlib.contextmanager
def app():
    child=subprocess.Popen(['node',str(Path(__file__).with_name('equip-reply-fixture.mjs'))],
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    def line():
        assert select.select([child.stdout],[],[],9)[0]
        return json.loads(child.stdout.readline())
    try:
        origin=line()['origin']
        assert origin.startswith('http://127.0.0.1:')
        def audit():
            child.stdin.write('audit\n');child.stdin.flush();return line()
        yield origin,audit
    finally:
        if child.poll() is None:child.terminate()
        _,err=child.communicate(timeout=9)
        assert child.returncode==0,err

def check(browser,origin,audit,width):
    ctx=browser.new_context(viewport={'width':width,'height':740},service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    try:
        p=ctx.new_page()
        p.goto(origin+'/profile',wait_until='domcontentloaded')
        p.locator('#auth [name=username]').fill('EquipPilot')
        p.locator('#auth [name=password]').fill('local-only equip phrase 269')
        p.locator('#auth [value=register]').click()
        item=p.locator('button[data-item-id=mint]')
        item.click();p.locator('#shop-accept').click()
        expect(item).to_have_text('Выбрать')
        p.evaluate(INJECT)
        def until(mode):p.evaluate('m=>equipQA.mode=m',mode)
        until('committed')
        item.press('Enter')
        p.wait_for_function('equipQA.committed===1')
        assert audit()==dict(equipped=['mint'],balances=[40],items=['mint'],debits=[-60])
        expect(item).to_have_text('Выбран',timeout=8000)
        expect(item.locator('..')).to_be_focused()
        until('unsent')
        reset=p.locator('#reset')
        reset.press('Enter')
        expect(p.locator('#status')).to_have_text('Не удалось подтвердить смену облика. Проверь текущий облик и попробуй ещё раз.',timeout=8000)
        assert audit()==dict(equipped=['mint'],balances=[40],items=['mint'],debits=[-60])
        assert p.evaluate('equipQA.writes===2&&equipQA.aborts===2')
        until('committed')
        reset.press('Enter')
        expect(p.locator('#equipped')).to_have_text('Текущий облик: Обычный',timeout=8000)
        expect(p.locator('#equipped')).to_be_focused()
        assert p.evaluate('equipQA.writes===3&&equipQA.committed===2&&equipQA.aborts===3')
        p.reload(wait_until='domcontentloaded')
        expect(p.locator('#equipped')).to_have_text('Текущий облик: Обычный')
        expect(p.locator('#balance')).to_have_text('Игровые монеты: 40')
        assert audit()==dict(equipped=[None],balances=[40],items=['mint'],debits=[-60])
        return dict(engine=browser.version,width=width,equipConfirmed=True,unsentResetDidNotWrite=True,
            committedResetConfirmed=True,noExtraPost=True,balance=40,focusPreserved=True)
    finally:ctx.close()

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as (origin,audit):
                rows.append(check(browser,origin,audit,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
