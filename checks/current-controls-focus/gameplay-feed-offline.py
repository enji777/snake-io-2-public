"""Loopback: real wall collision, then OS offline event while SSE stays alive."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import accepted, actor, app, frame, join


with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ['CHROMIUM']) as browser, app('gameplay-feed-fixture.mjs') as origin:
    with actor(browser, origin, 1280) as (driver, _), actor(browser, origin, 390) as (viewer, writes):
        room=join(driver,'EdgeWitness','sandbox')
        join(viewer,'FeedWitness',friend=room)
        driver.wait_for_function('() => qaControls.frame?.self?.alive')
        current=frame(driver)
        arrow='ArrowUp' if current['self']['y']<current['world']['height']/2 else 'ArrowDown'
        driver.locator('#board').focus()
        accepted(driver,lambda:driver.keyboard.down(arrow),False)
        driver.keyboard.up(arrow)
        feed=viewer.locator('#gameplay-feed')
        announcement=viewer.locator('#gameplay-announcement')
        label='EdgeWitness · удар о стену'
        expect(feed).to_contain_text(label,timeout=14000)
        expect(feed).to_be_visible()
        expect(announcement).to_have_text(label)
        viewer.evaluate("""() => {
          Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
          dispatchEvent(new Event('offline'));
        }""")
        expect(feed).to_be_hidden(timeout=650)
        expect(announcement).to_be_empty()
        tick=frame(viewer)['tick']
        viewer.wait_for_function('t => qaControls.frame.tick>t+2',arg=tick)
        expect(feed).to_be_hidden()
        viewer.evaluate("""() => {delete navigator.onLine;dispatchEvent(new Event('online'));}""")
        expect(feed).to_contain_text(label)
        expect(feed).to_be_visible()
        expect(announcement).to_be_empty()
        assert writes==['room']
        print(json.dumps({'actualCollision':True,'feedHiddenWhileOffline':True,
                          'bufferDidNotAnnounce':True,'freshSameRoomFeedWithoutDuplicate':True}),flush=True)
