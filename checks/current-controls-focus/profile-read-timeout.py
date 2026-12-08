"""Loopback: bound one hung initial profile GET and allow an explicit retry."""
import json,os
from playwright.sync_api import expect,sync_playwright
from run import actor,app

PROBE=r"""(() => {
 if(location.pathname!=='/profile')return;
 const native=window.fetch;
 window.readWitness={calls:0,bounded:false,aborted:false};
 window.fetch=(url,options)=>{
   if(url!=='/api/account/me')return native(url,options);
   const witness=readWitness;
   if(++witness.calls!==1)return native(url,options);
   witness.bounded=options?.signal instanceof AbortSignal;
   return new Promise((resolve,reject)=>{
     options?.signal?.addEventListener('abort',()=>{
       witness.aborted=true;reject(options.signal.reason);
     },{once:true});
   });
 };
})();"""

def check(browser,origin,baseline):
    with actor(browser,origin,320) as (page,events):
        page.locator('#shell-account-button').press('Enter')
        profile=page.frame_locator('#shell-profile-frame')
        profile.locator('#auth [name=username]').fill('PanelTimeoutQA')
        profile.locator('#auth [name=password]').fill('only-synthetic-profile-read-timeout-32')
        profile.locator('#auth [value=register]').click()
        expect(profile.locator('#nick')).to_have_text('PanelTimeoutQA')
        page.locator('button[data-shell-close="shell-profile"]').click()
        page.add_init_script(PROBE)
        page.locator('#shell-account-button').press('Enter')
        witness=lambda:profile.locator('body').evaluate('el=>el.ownerDocument.defaultView.readWitness')
        expect(profile.locator('body')).to_be_visible()
        page.wait_for_function("""()=>document.getElementById('shell-profile-frame').contentWindow.readWitness?.calls===1""")
        if baseline:
            assert witness()=={'calls':1,'bounded':False,'aborted':False}
            expect(profile.locator('#profile-read-status')).to_be_hidden()
            return {'initialProfileReadHadNoDeadline':True}
        expect(profile.locator('#profile-read-status')).to_contain_text('Не удалось загрузить профиль',timeout=8100)
        assert witness()=={'calls':1,'bounded':True,'aborted':True}
        retry=profile.locator('#profile-read-retry')
        expect(retry).to_be_visible()
        retry.focus()
        retry.evaluate('el=>{el.click();el.click();}')
        expect(profile.locator('#nick')).to_have_text('PanelTimeoutQA')
        expect(profile.locator('#nick')).to_be_focused()
        expect(profile.locator('#balance')).to_have_text('Игровые монеты: 100')
        expect(profile.locator('#profile-read-status')).to_be_empty()
        expect(retry).to_be_hidden()
        assert witness()=={'calls':2,'bounded':True,'aborted':True}
        assert events==[]
        return {'hungReadBounded':True,'manualRetryRestoredLastAccount':True,
          'duplicateActivationCoalesced':True,'focusMovedToProfile':True}

if __name__=='__main__':
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser,app() as origin:
        print(json.dumps(check(browser,origin,os.getenv('QA_BASELINE')=='1')),flush=True)
