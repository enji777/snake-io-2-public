"""Loopback: a double room parameter cannot join/resume or create a room."""
import json
import os
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'current-controls-focus'))
from playwright.sync_api import expect, sync_playwright
from run import actor,app,join

def check(browser,origin,width):
    with actor(browser,origin,1280) as (host,_),actor(browser,origin,width) as (guest,writes):
        room=join(host,'InviteUniqueHost','sandbox')
        link=origin+'/?room='+room
        guest.goto(link+'&room=ABC234&keep=1')
        field=guest.locator('#friend-code')
        expect(field).to_have_value('',timeout=2000)
        expect(field).to_have_attribute('aria-invalid','true')
        expect(guest.locator('#friend-code-note')).to_contain_text('несколько кодов')
        expect(guest.locator('#submit')).to_be_disabled()
        field.press('Enter')
        assert not writes
        guest.locator('#clear-friend-code').click()
        expect(guest.locator('#submit')).to_have_text('Создать комнату')
        assert guest.url==origin+'/?keep=1' and not writes
        guest.goto(link)
        expect(field).to_have_value(room)
        assert not writes
        # The valid normal link still waits for the player's join action.
        join(guest,'InviteUniqueGuest',friend=room)
        guest.evaluate("r=>{window.qaControlsExpectedClosedStreams=new Set(['/room/'+r+'/stream']);}",room)
        guest.goto(link+'&room='+room)
        expect(field).to_have_value('')
        expect(guest.locator('#game')).to_be_hidden()
        assert writes==['room']
        field.fill(room)
        expect(field).not_to_have_attribute('aria-invalid','true')
        assert guest.url==origin+'/' and writes==['room']
        return dict(engine=browser.version,width=width,duplicateBlocked=True,
                    ordinaryInviteManual=True,noDuplicateResume=True,clearKeptOtherQuery=True)

if __name__=='__main__':
    with sync_playwright() as pw:
        rows=[]
        for kind,name,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
            if name in os.environ:
                with getattr(pw,kind).launch(executable_path=os.environ[name]) as browser,app() as origin:
                    rows.append(check(browser,origin,width))
        assert rows
        print(json.dumps(rows))
