"""Loopback Chromium proof for per-arena personal bests from real server finals."""
import json
import os
import re

from playwright.sync_api import expect, sync_playwright
from run import actor, app, join, result_list, safe_heading

BEST = 'snake.training-best.v1'
ARENA = {'night': 'Ночной биом', 'ice': 'Лёд'}
SCORE = re.compile(r'^(\d+) ед\.$')


def records(page):
    return page.evaluate('key => JSON.parse(localStorage.getItem(key))', BEST)


def tap(page, selector):
    page.locator(selector).tap()


def leave(page):
    page.evaluate("""() => {
      const room=JSON.parse(sessionStorage.getItem('snake.resume.v1')).room;
      (window.qaControlsExpectedClosedStreams ??= new Set()).add('/room/'+room+'/stream');
    }""")
    tap(page, '#leave')
    expect(page.locator('#lobby')).to_be_visible(timeout=5000)


def training(page, arena):
    page.locator('#play-arena').select_option(arena)
    tap(page, '#solo')
    expect(page.locator('#status')).to_have_text('В сети')
    expect(page.locator('#training-best-note')).to_be_hidden()
    tap(page, '#round-start')
    page.wait_for_function(
        "() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive",
        timeout=4000,
    )
    expect(page.locator('#training-best-note')).to_be_hidden()
    safe_heading(page)
    return score(page)


def score(page):
    result = page.locator('#round-results li.result-own strong')
    expect(result).to_have_text(SCORE, timeout=12500)
    value = int(SCORE.fullmatch(result.inner_text())[1])
    assert value > 0, 'pickup fixture should seed a real score via normal pickup physics'
    return value


def new_best(page, arena, value):
    note = page.locator('#training-best-note')
    expect(note).to_be_visible()
    expect(note).to_contain_text(ARENA[arena])
    expect(note).to_contain_text('Новый личный рекорд: '+str(value)+' ед.')


def scenario(browser, origin):
    with actor(browser, origin, 390, touch=True) as (page, _), actor(browser, origin, 1280) as (peer, _):
        assert records(page) is None
        night = training(page, 'night')
        new_best(page, 'night', night)
        assert records(page) == {'night': night}
        leave(page)
        expect(page.locator('#training-best-note')).to_be_hidden()
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#lobby')).to_be_visible()
        assert records(page) == {'night': night}

        # Pick an existing valid record that normal pickups cannot beat in the
        # fixture's seven-second round; no final report or score is mocked.
        previous = 10000
        page.evaluate('([key, score]) => localStorage.setItem(key,JSON.stringify({night:score}))',
                      [BEST, previous])
        lower = training(page, 'night')
        assert lower < previous
        note = page.locator('#training-best-note')
        expect(note).to_be_visible()
        expect(note).to_contain_text(ARENA['night'])
        expect(note).to_contain_text(f'{previous} ед.')
        expect(note).not_to_contain_text('Новый личный рекорд')
        assert records(page) == {'night': previous}
        leave(page)

        ice = training(page, 'ice')
        new_best(page, 'ice', ice)
        assert records(page) == {'night': previous, 'ice': ice}
        leave(page)

        room = join(page, 'RecordPrivateRoom', touch=True)
        join(peer, 'RecordPrivateGuest', friend=room)
        tap(page, '#round-start')
        for player in (page, peer):
            player.wait_for_function(
                "() => qaControls.frame?.phase==='active'&&qaControls.frame.self?.alive",
                timeout=4000,
            )
            safe_heading(player)
        for player in (page, peer):
            assert score(player) > 0
            expect(player.locator('#training-best-note')).to_be_hidden()
        assert result_list(page) == result_list(peer)
        assert records(page) == {'night': previous, 'ice': ice}
        assert records(peer) is None

        return {'viewport': 390, 'firstNight': night, 'lowerNight': lower,
                'firstIce': ice, 'reloadKeepsRecord': True, 'normalFinalExcluded': True}


if __name__ == '__main__':
    with app('pickup-fixture.mjs') as origin, sync_playwright() as pw, pw.chromium.launch(
        executable_path=os.environ['CHROMIUM'],
        args=['--no-proxy-server', '--disable-dev-shm-usage'],
    ) as browser:
        print(json.dumps({'chromium': browser.version, **scenario(browser, origin)},
                         ensure_ascii=False), flush=True)
