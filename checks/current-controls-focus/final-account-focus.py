from run import *

def scenario(browser,origin,signed_initially):
    user=('QA_Signed_' if signed_initially else 'QA_Guest_')+browser.browser_type.name
    with actor(browser,origin,390,True) as (page,events):
        page.evaluate('window.qaControlsClosing=true')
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
        if not signed_initially:
            note=page.locator('#result-reward-note')
            expect(note).to_contain_text('заново зайди в комнату или создай новую')
            old_seat=page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")
            def wallet():
                reply=page.request.get(origin+'/api/account/me')
                assert reply.ok
                profile=reply.json()
                return profile['balance'],[match['coins'] for match in profile['recentMatches']]
            def play():
                with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/start-round')) as reply:
                    page.locator('#round-start').tap()
                assert reply.value.ok,(reply.value.status,reply.value.text())
                expect(results).to_be_hidden()
                expect(results.locator('li')).to_have_count(1,timeout=7500)
            assert wallet()==(100,[])
            play()
            assert wallet()==(100,[]) and len(events)==3,events
            expect(note).to_contain_text('заново зайди в комнату')
            assert page.evaluate("JSON.parse(sessionStorage.getItem('snake.resume.v1'))")==old_seat
            page.locator('#leave').tap()
            expect(page.locator('#lobby')).to_be_visible()
            page.locator('#friend-code').fill('')
            assert join(page,'QASignedFresh',touch=True)!=old_seat['room']
            play()
            expect(page.locator('#open-final-reward-profile')).to_be_visible()
            assert wallet()==(110,[10])
            assert events==['room','start-round','start-round','leave','room','start-round'],events
        print(browser.browser_type.name,'signed out' if signed_initially else 'registered after final','focus remained on unchanged accepted final',flush=True)

with app('keyboard-final-fixture.mjs') as origin,sync_playwright() as pw:
 for kind,env in [('chromium','CHROMIUM'),('webkit','QA_WEBKIT')]:
    if os.getenv('QA_ONLY') not in (None,kind):continue
    with getattr(pw,kind).launch(executable_path=os.environ[env]) as b:
        for signed in (True,False): scenario(b,origin,signed)
