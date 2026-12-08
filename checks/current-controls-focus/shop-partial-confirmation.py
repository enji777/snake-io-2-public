"""Loopback: mask only genuine local mutation replies; read the ledger independently."""
import importlib.util
import json
import os
from pathlib import Path
from playwright.sync_api import expect,sync_playwright

spec=importlib.util.spec_from_file_location('fixture',Path(__file__).with_name('equip-reply-timeout.py'))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
PROBE=r"""()=>{
 const native=window.fetch;
 const q=window.shopPartial={mode:'',writes:[],readback:0,waiting:'',maskReadback:false};
 window.fetch=async (url,opts)=>{
   const name=typeof url==='string'?url.split('/').at(-1):'';
   const partial=(res,body)=>new Response(JSON.stringify(body),{status:res.status,headers:{'Content-Type':'application/json'}});
   if(name==='me'&&q.waiting){
     q.waiting='';q.readback++;
     const read=await native(url,opts);
     if(q.maskReadback&&read.ok){q.maskReadback=false;return partial(read,{});}
     return read;
   }
   if(name==='me'&&q.mode==='preflight'){
     q.mode='';return partial(await native(url,opts),{id:2,name:'Incomplete',balance:100});
   }
   if(!['buy','equip'].includes(name))return native(url,opts);
   q.writes.push({name,body:JSON.parse(opts.body)});
   const res=await native(url,opts);
   if(res.ok&&q.mode===name){
     q.mode='';q.waiting=name;
     const body=await res.json();
     return partial(res,{id:body.id,name:body.name,balance:body.balance,equipped:body.equipped,applied:body.applied});
   }
   return res;
 };
}"""

def panel(browser,origin,name):
    ctx=browser.new_context(viewport={'width':320,'height':844},service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
    p=ctx.new_page()
    p.goto(origin+'/profile',wait_until='domcontentloaded')
    p.locator('#auth [name=username]').fill(name)
    p.locator('#auth [name=password]').fill('owned-loopback-partial-shop-only-69')
    p.locator('#auth [value=register]').click()
    expect(p.locator('#balance')).to_have_text('Игровые монеты: 100')
    p.evaluate(PROBE)
    return p

def activate_buy(p,mode):
    p.locator('button[data-item-id=mint]').click()
    if mode:p.evaluate('mode=>shopPartial.mode=mode',mode)
    p.locator('#shop-accept').click()

def check(browser,origin,audit,baseline):
    p=panel(browser,origin,'MaskedShopPilot')
    try:
        activate_buy(p,'buy')
        state=lambda:p.evaluate('shopPartial')
        if baseline:
            expect(p.locator('#status')).to_have_text('Облик добавлен в инвентарь.')
            expect(p.locator('button[data-item-id=mint]')).to_have_count(0)
            assert state()['readback']==0
            assert audit()==dict(equipped=[None],balances=[40],items=['mint'],debits=[-60])
            return {'oneLocalDebit':True,'unverifiedSuccessAndMissingShop':True,'readback':0}
        mint=p.locator('button[data-item-id=mint]')
        expect(mint).to_have_text('Выбрать')
        expect(p.locator('#status')).to_have_text('Облик уже в инвентаре.')
        assert state()['readback']==1 and len(state()['writes'])==1
        p.evaluate("shopPartial.mode='equip'")
        mint.click()
        expect(mint).to_have_text('Выбран')
        assert state()['readback']==2 and len(state()['writes'])==2
        p.evaluate("shopPartial.mode='equip'")
        p.locator('#reset').click()
        expect(p.locator('#equipped')).to_have_text('Текущий облик: Обычный')
        assert state()['readback']==3 and len(state()['writes'])==3
        assert audit()==dict(equipped=[None],balances=[40],items=['mint'],debits=[-60])
    finally:p.context.close()
    p=panel(browser,origin,'PendingShopPilot')
    try:
        activate_buy(p,'preflight')
        expect(p.locator('#status')).to_have_text('Не удалось проверить аккаунт. Покупка не отправлена.')
        assert p.evaluate('shopPartial.writes.length')==0
        p.evaluate('shopPartial.maskReadback=true')
        activate_buy(p,'buy')
        expect(p.locator('#status')).to_contain_text('Покупка не подтверждена.')
        expect(p.locator('#balance')).to_have_text('Игровые монеты: 100')
        expect(p.locator('button[data-item-id=mint]')).to_have_text('Купить · 60')
        details=p.evaluate("""()=>({state:shopPartial,
          pending:JSON.parse(sessionStorage.getItem('snake-shop-pending-v2'))})""")
        assert len(details['state']['writes'])==1 and details['state']['readback']==1
        assert details['pending']['entries'][0][2]==details['state']['writes'][0]['body']['requestId']
        assert audit()==dict(equipped=[None,None],balances=[40,40],items=['mint','mint'],debits=[-60,-60])
        p.reload(wait_until='domcontentloaded')
        expect(p.locator('#balance')).to_have_text('Игровые монеты: 40')
        expect(p.locator('button[data-item-id=mint]')).to_have_text('Выбрать')
    finally:p.context.close()
    return {'maskedBuyEquipAndResetReconciled':True,'invalidPreflightSentNoBuy':True,
            'ambiguousReadPreservedViewAndPendingId':True,'oneDebitPerAccount':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,fixture.app() as (origin,audit):
        print(json.dumps(check(browser,origin,audit,os.getenv('QA_BASELINE')=='1')),flush=True)
