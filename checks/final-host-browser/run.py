"""Real two-client finished round: connection loss, same host return, explicit handoff."""
import os
from pathlib import Path
import subprocess
import sys
from playwright.sync_api import sync_playwright, expect

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'current-controls-focus'))
from run import actor, join, result_list  # noqa: E402

ENGINE=os.environ.get('SNAKE_QA_ENGINE','chromium')
with subprocess.Popen(['node','--input-type=module','-e','''
 import {makeUnifiedServer} from './server.mjs';
 const app=makeUnifiedServer({dbPath:':memory:',roundOptions:{seconds:6,countdown:.6}});
 app.listen(0,'127.0.0.1',()=>console.log(app.address().port));
 process.once('SIGTERM',()=>void app.stop());
'''],cwd=sys.argv[1],stdout=subprocess.PIPE,text=True) as server:
    try:
        origin='http://127.0.0.1:'+str(int(server.stdout.readline()))
        with sync_playwright() as pw:
            extra=dict(args=['--no-sandbox','--no-proxy-server','--disable-dev-shm-usage']) if ENGINE=='chromium' else {}
            browser=getattr(pw,ENGINE).launch(executable_path=os.environ['SNAKE_QA_BROWSER'],**extra)
            with actor(browser,origin,1280) as (host,host_posts), actor(browser,origin,390,True) as (peer,peer_posts):
                room=join(host,'QAReturningHost')
                join(peer,'QAFinalPeer',friend=room,touch=True)
                expect(host.locator('#round-start-roster-note')).to_contain_text('2 из 2')
                host.locator('#round-start').click()
                for page in [host,peer]:
                    expect(page.locator('#round-results')).to_be_visible(timeout=14000)
                final=result_list(peer)
                assert len(final)==2 and final==result_list(host)
                before=host.evaluate("sessionStorage.getItem('snake.resume.v1')")
                assert before
                note=peer.locator('#result-replay')
                start=peer.locator('#round-start')
                expect(note).to_have_text('Следующий раунд запускает хозяин комнаты.')
                expect(start).to_be_hidden()
                host.goto(origin+'/health',wait_until='domcontentloaded')
                expect(note).to_contain_text('У хозяина пропала связь',timeout=4500)
                expect(peer.locator('#round-results')).to_be_visible()
                expect(start).to_be_hidden()
                assert result_list(peer)==final
                host.goto(origin+'/',wait_until='domcontentloaded')
                expect(host.locator('#status')).to_have_text('В сети',timeout=8500)
                expect(host.locator('#round-results')).to_be_visible()
                assert host.evaluate("sessionStorage.getItem('snake.resume.v1')")==before
                expect(note).to_have_text('Следующий раунд запускает хозяин комнаты.')
                assert result_list(host)==result_list(peer)==final
                # The observer clones the stream; explicit exit intentionally aborts that clone.
                host.evaluate('path => {window.qaControlsExpectedClosedStreams = new Set([path]);}',f'/room/{room}/stream')
                host.locator('#leave').click()
                expect(host.locator('#lobby')).to_be_visible()
                expect(note).to_have_text('Новый раунд пройдёт в этой же комнате.')
                expect(start).to_have_text('Ещё раунд')
                expect(start).to_be_enabled()
                assert result_list(peer)==final
                assert len([p for p in host_posts if p=='start-round'])==1 and 'start-round' not in peer_posts
            print(f'{ENGINE}: same final across actual host stream loss, same-seat return and explicit host transfer; no replay triggered')
            browser.close()
    finally:
        server.terminate()
        assert server.wait(timeout=10)==0
