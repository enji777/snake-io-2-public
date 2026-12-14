from run import *

def scenario(browser,origin,signed_initially):
    user=('QA_Signed_' if signed_initially else 'QA_Guest_')+browser.browser_type.name
    with actor(browser,origin,390,True) as (page,_):
        def register():
            r=page.request.post(origin+'/api/account/register',data={'username':user,'password':'disposable-focus-check-0378'})
            assert r.status==201,r.status
        def identity_refresh():
            page.evaluate("window.dispatchEvent(new Event('online'))")
        if signed_initially:
            register()
            identity_refresh()
            expect(page.locator('#shell-player')).to_have_text(user)
        join(page,'QAFocus',touch=True)
        page.locator('#round-start').tap()
        results=page.locator('#round-results')
        expect(results.locator('li')).to_have_count(1,timeout=7500)
        final=results.inner_text()
        action=page.locator('#open-final-reward-profile' if signed_initially else '#open-guest-next-profile')
        expect(action).to_be_visible(timeout=5000)
        action.focus()
        expect(action).to_be_focused()
        if signed_initially:
            response=page.request.post(origin+'/api/account/logout',data={})
            assert response.status==200,response.status
        else:
            register()
        identity_refresh()
        expect(action).to_be_hidden()
        expect(results).to_be_focused()
        assert results.inner_text()==final
        assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
        print(browser.browser_type.name,'signed out' if signed_initially else 'registered after final','focus remained on unchanged accepted final',flush=True)

with app('keyboard-final-fixture.mjs') as origin,sync_playwright() as pw:
 for kind,env in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
    if os.getenv('QA_ONLY') not in (None,kind):continue
    with getattr(pw,kind).launch(executable_path=os.environ[env]) as b:
        for signed in (True,False): scenario(b,origin,signed)
