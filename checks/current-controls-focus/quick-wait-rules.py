"""Loopback: the queue explains bot policy only where server settings enable it."""
import os
from playwright.sync_api import expect, sync_playwright
from run import app

with sync_playwright() as pw:
 for kind,key,width in [('chromium','CHROMIUM',320),('webkit','QA_WEBKIT',390)]:
  with getattr(pw,kind).launch(executable_path=os.environ[key]) as browser:
   for flavor in ('live','off','guestBot'):
    with app('quick-wait-rules-fixture.mjs',origin_key=flavor) as origin:
     page=browser.new_page(viewport=dict(width=width,height=660),is_mobile=True,has_touch=True)
     errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
     page.goto(origin+'/online')
     minor=page.locator('#quick-wait-rules')
     expect(minor).to_be_hidden()
     page.locator('#quick').tap()
     expect(minor).to_be_visible(timeout=5000)
     expect(minor).to_have_text('Ищем другого игрока. Быстрые матчи без монет.' if flavor=='off'
          else 'Если за 2,75 с при стабильной связи не найдётся игрок, может подключиться бот. Без монет.')
     assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
     tag=page.locator('#quick-tag')
     expect(tag).to_have_text('Без рейтинга и наград')
     if flavor!='off':
      expect(minor).to_be_hidden(timeout=7000)
      # A tested local game has only this guest, so a marked bot must
      # have started the round before the game HUD starts counting down.
      expect(page.locator('#scores')).to_contain_text('[бот]',timeout=7000)
      expect(tag).to_have_text('Соперник — бот · без наград')
      expect(tag).to_have_attribute('data-bot-opponent','')
      assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
     else:
      peer=browser.new_page(viewport=dict(width=width,height=660))
      peer.goto(origin+'/online')
      peer.locator('#quick').click()
      expect(minor).to_be_hidden(timeout=6500)
      expect(tag).not_to_have_attribute('data-bot-opponent','')
      expect(tag).to_have_text('Без рейтинга и наград')
      peer.close()
     print(kind,width,flavor,'policy matches actual queue',flush=True)
     assert not errors,errors
     page.close()
