"""Loopback: a unique fresh room restores the selected form, not other cached rows."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from run import actor, app


def check(browser, root, width):
    secret = 'fixtureRoom9'
    with actor(browser, root, 1280) as (host, _), actor(browser, root, width) as (guest, writes):
        host.locator('[name=nick]').fill('PartialHost')
        host.locator('#room-access').select_option('password')
        host.locator('#room-password').fill(secret)
        host.locator('#submit').click()
        expect(host.locator('#status')).to_have_text('В сети')
        room = host.locator('#room-code').inner_text()
        guest.locator('#room-directory summary').press('Enter')
        card = guest.locator(f'[data-room-code="{room}"]')
        expect(card).to_contain_text('Нужен пароль')
        card.press('Enter')
        password = guest.locator('#room-password')
        password.fill(secret)
        submit = guest.locator('#submit')
        expect(submit).not_to_have_attribute('aria-disabled', 'true')
        path = root + '/rooms'
        row_mode = 'conflict'
        other = 'ABCDEF' if room != 'ABCDEF' else 'BCDEFG'

        def respond(route):
            source = route.fetch(max_redirects=0)
            rows = source.json()['rooms']
            selected = next(row for row in rows if row['code'] == room)
            extras = {'conflict': {**selected, 'players': selected['players'] + 1},
                      'other': {'code': other}}
            route.fulfill(response=source, json={'rooms': [selected, extras[row_mode]]})

        guest.route(path, respond)
        refresh = guest.locator('#refresh-room-directory')
        status = guest.locator('#room-directory-status')
        refresh.press('Enter')
        expect(status).to_contain_text('Часть комнат не удалось загрузить')
        expect(card).to_contain_text('Доступность не подтверждена')
        expect(submit).to_have_attribute('aria-disabled', 'true')
        expect(password).to_have_value(secret)
        assert not writes

        row_mode = 'other'
        refresh.press('Enter')
        expect(card).to_contain_text('Нужен пароль')
        expect(submit).not_to_have_attribute('aria-disabled', 'true', timeout=2000)
        expect(password).to_have_value(secret)
        expect(status).to_contain_text('Часть комнат не удалось загрузить')
        expect(guest.locator(f'[data-room-code="{other}"]')).to_have_count(0)
        assert not writes
        password.press('Enter')
        expect(guest.locator('#status')).to_have_text('В сети')
        expect(guest.locator('#room-code')).to_have_text(room)
        assert writes == ['room'], writes
        return {'engine': browser.version, 'width': width, 'conflictingCardBlocked': True,
                'uniqueFreshCardRestoredForm': True, 'oneExplicitAdmission': True}


if __name__ == '__main__':
    with sync_playwright() as pw:
        rows = []
        for engine, width in [('chromium', 320), ('webkit', 390)]:
            if engine not in os.getenv('QA_ENGINES', 'chromium,webkit').split(','):
                continue
            executable = os.environ.get(engine.upper())
            args = {'executable_path': executable} if executable else {}
            with getattr(pw, engine).launch(**args) as browser, app() as root:
                rows.append(check(browser, root, width))
        print(json.dumps(rows, ensure_ascii=False), flush=True)
