"""Profile stays usable while catalog fetch waits; retry restores store in place."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import app

INJECT=r"""()=>{
 const real=fetch,q=window.catalogQA={calls:0,aborts:0,buy:0,register:0};
 window.fetch=async (url,opts)=>{
  if(url==='/api/account/register')q.register++;
  if(url==='/api/account/buy')q.buy++;
  if(url==='/api/account/catalog'&&++q.calls===1){
   const response=await real(url,opts);
   return new Response(new ReadableStream({start(out){
    const stop=()=>{q.aborts++;out.error(opts.signal.reason);};
    if(opts?.signal?.aborted)stop();
    else opts?.signal?.addEventListener('abort',stop,{once:true});
   }}),{status:response.status,headers:response.headers});
  }
  return real(url,opts);
 };
}"""

def check(browser,origin,width):
    ctx=browser.new_context(viewport={'width':width,'height':740},service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    ctx.add_init_script('('+INJECT+')()')
    try:
        p=ctx.new_page()
        p.goto(origin+'/profile',wait_until='commit')
        p.wait_for_function('()=>window.catalogQA?.calls===1',timeout=4000)
        p.locator('#auth [name=username]').fill('CatalogPilot')
        p.locator('#auth [name=password]').fill('disposable catalog QA phrase 413')
        p.locator('#auth [value=register]').click()
        expect(p.locator('#nick')).to_have_text('CatalogPilot',timeout=3500)
        expect(p.locator('#balance')).to_have_text('Игровые монеты: 100')
        expect(p.locator('#history')).to_be_visible()
        assert p.evaluate('()=>catalogQA.aborts===0 && catalogQA.register===1')
        expect(p.locator('#shop-catalog-status')).to_have_text('Не удалось загрузить облики.',timeout=8500)
        retry=p.locator('#shop-catalog-retry')
        retry.press('Enter')
        mint=p.locator('button[data-item-id=mint]')
        expect(mint).to_have_text('Купить · 60')
        expect(retry).to_be_hidden()
        expect(p.locator('#shop-title')).to_be_focused()
        assert p.evaluate('()=>catalogQA.calls===2&&catalogQA.aborts===1&&catalogQA.buy===0')
        mint.click()
        p.locator('#shop-accept').click()
        expect(p.locator('#balance')).to_have_text('Игровые монеты: 40')
        expect(mint).to_have_text('Выбрать')
        assert p.evaluate('()=>catalogQA.buy===1&&catalogQA.register===1')
        return dict(engine=browser.version,width=width,registeredWhileHeld=True,historyVisible=True,
                    retryInPlace=True,focusRestored=True,onePurchase=True)
    finally:ctx.close()

if __name__=='__main__':
    rows=[]
    with sync_playwright() as pw:
        for kind,width in [('chromium',320),('webkit',390)]:
            if kind not in os.getenv('QA_ENGINES','chromium,webkit').split(','):continue
            opts={'executable_path':os.environ['CHROMIUM']} if kind=='chromium' else {}
            with getattr(pw,kind).launch(**opts) as browser,app() as origin:
                rows.append(check(browser,origin,width))
    print(json.dumps(rows,ensure_ascii=False),flush=True)
