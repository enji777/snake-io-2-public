"""Private post-run digest of verified numeric evidence only."""
from pathlib import Path
import math, json, hashlib, sys
d=Path(sys.argv[1])
def read_bounded(p,limit):
    assert p.is_file() and p.stat().st_size<=limit
    return p.read_bytes()
app=read_bounded(d/'full.log',20_000_000).decode()
def record(prefix):
    lines=[line[line.index(prefix):] for line in app.splitlines() if prefix in line]
    assert len(lines)==1, prefix
    return json.loads(lines[0])
trace=record('{"scope":"functional calibration')
traffic=record('{"ownedTrafficRaw"')
p=d/'timing/timing-v1.ndjson'
raw=read_bounded(p,2_000_000)
lines=raw.splitlines()
header,*body,tail=map(json.loads,lines)
assert header['kind']=='snake-owned-timing' and tail['kind']=='end'
terminal_bytes=json.dumps({k:tail[k] for k in ('kind','rows','pages')},separators=(',',':')).encode()
sha=hashlib.sha256(b'\n'.join([*lines[:-1],terminal_bytes,b''])).hexdigest()
assert sha==tail['sha256']==trace['timing']['artifact']['contentSha256']
assert trace['topology']==[16,8,6] and trace['signed']==16 and trace['guests']==112
assert trace['audit']=={'settled':96,'paid':80,'outcomes':80,'pending':0,'capped':16,'earnedDays':1,'retainedSessions':16,'zeroStarts':16}
assert sum(w['exactInputAcks'] for w in trace['rounds'])==768
assert sum(bool(w['sideSessionChecked']) for w in trace['rounds'])==3
if any('resumedOriginalSeats' in wave for wave in trace['rounds']):
    assert [w['resumedOriginalSeats'] for w in trace['rounds']]==[0,4,0,4,0,4]
    assert sum(w['postResumeExactAcks'] for w in trace['rounds'])==12
    assert sum(w['signedResumes'] for w in trace['rounds'])==6
active=[r for r in body if r[-2:]==[16,128]]
assert len(active)==trace['timing']['fullTopology']
segments=[]
for r in active:
    if segments and r[0]==segments[-1][-1][0]+1:
        segments[-1].append(r)
    else:
        segments.append([r])
def quant(xs,q):
    return sorted(xs)[math.ceil(len(xs)*q)-1]/1000
report={'candidateScope':'disposable, unreserved local HTTPS/PostgreSQL; not QA-22 reference acceptance',
   'runtimeEvidence':trace,'fullTopologyIntervals':[
       {'sampleRows':len(s),'spanSeconds':round((s[-1][1]-s[0][1])/1_000_000,3)} for s in segments],
   'fullTopologyTimingMs':{name:{'p95':quant([r[i] for r in active],.95),
                               'p99':quant([r[i] for r in active],.99)}
       for i,name in enumerate(header['fields']) if 2<=i<=6},
   'timingFileSha256':hashlib.sha256(raw).hexdigest(),
   'traffic':traffic['ownedTrafficRaw']}
out=d/'Snake-io-128-Seats-Public-Economy-Evidence-2026-12-06.json'
out.write_text(json.dumps(report,separators=(',',':'))+'\n')
print(json.dumps({k:v for k,v in report.items() if k!='traffic'},ensure_ascii=False))
