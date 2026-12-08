from pathlib import Path
import os,json,re,subprocess,sys,tempfile,urllib.request
from release_manifest import verified_zip,write_verified
from ui_report_stamps import verify_ui_stamps
bundle=Path(sys.argv[1]).resolve(strict=True)
entries,release=verified_zip(bundle)
with tempfile.TemporaryDirectory(prefix='snake-fresh-package-') as name:
 root=Path(name)
 folder=root/'Snake-io';folder.mkdir()
 write_verified(entries,folder)
 verify_ui_stamps(folder)
 # A server can start and serve an invalid JavaScript file without noticing.
 # Parse delivered browser modules before any launcher/account checks.
 browser_sources=sorted((folder/'online/public').glob('*.js'))
 browser_sources += [folder/'unified/shell.js',folder/'accounts/panel.js']
 for source in browser_sources:
  checked=subprocess.run(['node','--check',str(source)],capture_output=True,timeout=10)
  if checked.returncode:
   raise RuntimeError(f'Browser JavaScript syntax check failed: {source.relative_to(folder)}')
 foreign=root/'foreign-cwd';foreign.mkdir()
 env={**os.environ,'PORT':'0','SNAKE_NO_OPEN':'1'}
 user={'username':'PackagedQA','password':'disposable-package-password-147'}
 def phase(creating):
  p=subprocess.Popen([str(folder/'start-linux.sh')],cwd=foreign,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  try:
   line=''
   for _ in range(10):
    line=p.stdout.readline()
    match=re.search(r'http://127\.0\.0\.1:[0-9]+/',line)
    if match: break
   else: raise RuntimeError('No loopback port announced')
   url=match.group()
   req=urllib.request.Request(url+'api/account/'+('register' if creating else 'login'),data=json.dumps(user).encode(),headers={'Content-Type':'application/json'})
   with urllib.request.urlopen(req,timeout=4) as res:
    assert res.status==(201 if creating else 200)
    assert json.load(res)['balance']==100
   with urllib.request.urlopen(url+'health',timeout=3) as res: assert json.load(res)=={'ok':True}
  finally:
   p.terminate(); _,err=p.communicate(timeout=10);assert p.returncode==0,err
 phase(True)
 assert (folder/'data/snake-accounts.sqlite').is_file() and not (foreign/'data').exists()
 phase(False)
 print('Verified source ID:',release['sourceId'])
 print('PASS: verified archive manifest, browser JavaScript syntax, launch from foreign cwd, /health, SQLite persistence, restart login and clean SIGTERM')
