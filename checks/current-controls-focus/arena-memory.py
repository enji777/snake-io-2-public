"""Loopback Chromium proof for saved arena, local record preview, and invites."""
import json
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from run import actor, app, join

ARENA = 'snake.play-arena.v1'
BEST = 'snake.training-best.v1'


def put(page, key, value):
    page.evaluate('([k,v]) => localStorage.setItem(k,JSON.stringify(v))', [key, value])


def get(page, key):
    return page.evaluate('k => JSON.parse(localStorage.getItem(k))', key)


def arena_request(response):
    return response.request.method == 'POST' and urlsplit(response.url).path == '/room'


def requests(page):
    seen = []
    page.on('request', lambda req: seen.append((req.method, urlsplit(req.url).path)))
    return seen


def reload_lobby(page):
    page.reload(wait_until='domcontentloaded')
    expect(page.locator('#lobby')).to_be_visible(timeout=5000)


def leave(page):
    page.evaluate("""() => {
      const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
      (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
    }""")
    page.locator('#leave').tap()
    expect(page.locator('#lobby')).to_be_visible(timeout=5000)


def change(page, key, expected):
    picker = page.locator('#play-arena')
    picker.focus()
    page.keyboard.press(key)
    expect(picker).to_have_value(expected)


def preview(page, arena, value):
    note = page.locator('#training-best-preview')
    expect(note).to_be_visible()
    expect(note).to_have_text(f'Рекорд тренировки · {arena}: {value} ед.')


def scenario(browser, origin):
    with actor(browser, origin, 390, touch=True) as (mobile, _), actor(browser, origin, 1280) as (host, _):
        picker = mobile.locator('#play-arena')
        note = mobile.locator('#training-best-preview')
        expect(note).to_have_count(1)
        expect(note).to_be_hidden()
        expect(picker).to_have_value('night')
        assert get(mobile, ARENA) is None

        # A non-string saved value must be ignored, not deemed a silent choice.
        invalid = {'arena':'ice'}
        put(mobile, ARENA, invalid)
        put(mobile, BEST, {'night':17})
        reload_lobby(mobile)
        expect(picker).to_have_value('night')
        assert get(mobile, ARENA) == invalid
        preview(mobile, 'Ночной биом', 17)
        seen = requests(mobile)
        change(mobile, 'End', 'ice')
        expect(note).to_have_text('Лёд: пока без личного рекорда')
        assert get(mobile, ARENA) == 'ice'
        assert get(mobile, BEST) == {'night':17}
        assert seen == [], seen

        picker.select_option('night')  # Synthetic change must not replace the explicit choice.
        expect(picker).to_have_value('night')
        assert get(mobile, ARENA) == 'ice'
        put(mobile, BEST, {'night':17,'ice':42})
        reload_lobby(mobile)
        expect(picker).to_have_value('ice')
        preview(mobile, 'Лёд', 42)
        assert get(mobile, ARENA) == 'ice'
        seen.clear()
        change(mobile, 'Home', 'night')
        preview(mobile, 'Ночной биом', 17)
        change(mobile, 'End', 'ice')
        preview(mobile, 'Лёд', 42)
        assert mobile.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert seen == [], seen

        # A true StorageEvent delivered to the first tab refreshes the current
        # preview without reload; no account or room operation is involved.
        tab = mobile.context.new_page()
        tab.goto(origin+'/', wait_until='domcontentloaded')
        put(tab, BEST, {'night':17,'ice':43})
        preview(mobile, 'Лёд', 43)
        expect(picker).to_have_value('ice')
        tab.close()
        assert seen == [], seen

        # The selected biome becomes a request parameter only when the player starts.
        with mobile.expect_response(arena_request) as training:
            mobile.locator('#solo').tap()
        assert training.value.request.post_data_json['arena'] == 'ice'
        expect(mobile.locator('#arena-name')).to_have_text('Лёд')
        expect(mobile.locator('#status')).to_have_text('В сети')
        leave(mobile)

        # Visit a genuine opposite-biome room link with the Ice setting retained.
        code = join(host, 'NightHost')
        expect(host.locator('#arena-name')).to_have_text('Ночной биом')
        mobile.goto(origin+'/?room='+code, wait_until='domcontentloaded')
        expect(mobile.locator('#friend-code')).to_have_value(code)
        join(mobile, 'IceGuest', friend=code, touch=True)
        expect(mobile.locator('#arena-name')).to_have_text('Ночной биом')
        assert get(mobile, ARENA) == 'ice'
        assert get(mobile, BEST) == {'night':17,'ice':43}
        leave(mobile)
        expect(note).to_be_hidden()  # Invite code still suppresses creation controls.
        mobile.locator('#clear-friend-code').tap()
        expect(picker).to_be_visible()
        expect(picker).to_have_value('ice')
        preview(mobile, 'Лёд', 43)
        return {'mobileViewport':390,'hostViewport':1280,'restoredSelection':True,
                'perBiomePreview':True,'emptyPreviewHidden':True,'selectionOfflineOnly':True,
                'previewReflectsSecondTab':True,'crossBiomeInviteUnaffected':True}


if __name__ == '__main__':
    with app() as origin, sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
        args=['--no-proxy-server', '--disable-dev-shm-usage'],
    ) as browser:
        print(json.dumps({'chromium':browser.version, **scenario(browser, origin)},
                         ensure_ascii=False), flush=True)
