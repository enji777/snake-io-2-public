"""Read-only, bounded acceptance summary for completed local duration diagnostics."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import median

MAX_TRACE=64*1024*1024
MAX_LINE=1024
MODES={'smoke':('smoke','smoke',30_000,3,4,12,0),
       'smoke-32':('smoke-32','smoke-32',30_000,4,8,4,28),
       'steady-32':('steady-32','steady-32',3_600_000,4,8,4,28),
       'steady-local':('steady','steady',3_600_000,16,8,16,112),
       'soak-local':('soak','soak',7_200_000,16,8,16,112)}

def require(value,why):
    if not value:raise ValueError(why)
    return value

def clean_file(path,limit):
    require(not path.is_symlink() and path.is_file(),'missing_or_nonregular_evidence')
    require(0<path.stat().st_size<=limit,'evidence_size_out_of_bounds')
    return path

def terminal_run(log, mode):
    path=clean_file(log,10*1024*1024)
    lines=path.read_text().splitlines()
    matched=[x for x in lines if x.startswith('{"scope":"functional calibration only; not capacity/SLA"')]
    require(len(matched)==1 and any(x.startswith('ℹ pass 1') for x in lines)
            and any(x.startswith('ℹ fail 0') for x in lines),'missing_successful_terminal_audit')
    payload=json.loads(matched[0])
    _,_,duration,rooms,seats,signed,guests=MODES[mode]
    d=payload['duration']; a=payload['audit']; waves=payload['rounds']
    require(d['mode']==mode and d['targetMs']==duration and d['workloadMs']>=duration,'duration_not_recorded')
    require(payload['topology']==[rooms,seats,len(waves)] and payload['signed']==signed and payload['guests']==guests
            and len(waves)>=2,'wrong_topology')
    require([w['wave'] for w in waves]==list(range(1,len(waves)+1)) and all(w['finals']==rooms and
            w['exactInputAcks']==rooms*seats for w in waves),'incomplete_wave_observations')
    paid_waves=min(len(waves),5)
    require(a['settled']==rooms*len(waves) and a['paid']==a['outcomes']==signed*paid_waves
            and a['capped']==signed*(len(waves)-paid_waves) and a['pending']==d['unsettledReceipts']==0
            and a['zeroStarts']==a['retainedSessions']==signed and a['earnedDays']==1
            and all(w['guestWalletRefusals']==guests for w in waves),'economy_audit_mismatch')
    require(d['successfulResumes']==sum(w['recovered'] for w in waves)
            and d['unexpectedDisconnects']==0,'recovery_audit_mismatch')
    return payload

def quant(values,q):
    require(len(values)>0,'empty_quantile')
    xs=sorted(values)
    return xs[max(0,math.ceil(q*len(xs))-1)]

def verified_trace(path,terminal):
    require(not path.parent.is_symlink(),'trace_directory_must_be_owned')
    precision=terminal['timing']
    rooms,seats,_=terminal['topology']; expected=[rooms,rooms*seats]
    h=hashlib.sha256(); whole=hashlib.sha256()
    timings=[[] for _ in range(5)]
    count=active=0; last_at=-1; prev_full=None; coverage_us=0; longer_gap_count=0; seal=None
    with clean_file(path,MAX_TRACE).open('rb') as stream:
        header=stream.readline(MAX_LINE+1); whole.update(header);h.update(header)
        row_header=json.loads(header)
        require(row_header=={'kind':'snake-owned-timing','version':1,'fields':precision['fields']},'invalid_header')
        while line:=stream.readline(MAX_LINE+1):
            require(len(line)<=MAX_LINE and line.endswith(b'\n') and seal is None,'invalid_trace_line')
            whole.update(line);x=json.loads(line)
            if isinstance(x,dict):
                require(set(x)=={'kind','rows','pages','sha256'} and x['kind']=='end','invalid_terminal_record')
                seal=x
                body=json.dumps({k:x[k] for k in ('kind','rows','pages')},separators=(',',':')).encode()
                h.update(body+b'\n')
                continue
            h.update(line)
            require(isinstance(x,list) and len(x)==9 and all(type(n) is int and n>=0 for n in x)
                    and x[0]==count+1 and x[1]>last_at and count<200_000,'invalid_timing_row')
            count+=1; last_at=x[1]
            if x[-2:]==expected:
                active+=1
                for j,col in enumerate(range(2,7)):timings[j].append(x[col])
                if prev_full is not None:
                    dt=x[1]-prev_full
                    if dt<=100_000:coverage_us+=dt
                    else:longer_gap_count+=1
                prev_full=x[1]
            else:prev_full=None
    require(seal and count==seal['rows']==precision['total']==precision['artifact']['rows']
            and active==precision['fullTopology'] and precision['dropped']==0 and seal['pages']==precision['pages']
            and h.hexdigest()==seal['sha256']==precision['artifact']['contentSha256'],'timing_digest_or_count_mismatch')
    out={'timingSha256':whole.hexdigest(),'allTickRows':count,'fullActiveTickRows':active,
         'conservativeFullActiveMs':round(coverage_us/1000),
         'fullActiveConsecutiveGapsOver100ms':longer_gap_count}
    out['fullActivePercentOfWorkload']=round(100*coverage_us/(terminal['duration']['workloadMs']*1000),2)
    require(0<out['fullActivePercentOfWorkload']<=100.50,'invalid_full_topology_coverage')
    out['fullActiveTimingMs']={name:{'p95':quant(samples,.95)/1000,'p99':quant(samples,.99)/1000}
                               for name,samples in zip(precision['fields'][2:7],timings)}
    return out

def resource_scan(run):
    d=run['duration']; ary=d['samples']; last=-1
    for s in ary:
        require(len(s)==9 and all(type(n) is int and n>=0 for n in s) and s[0]>last,'invalid_resources')
        last=s[0]
    require(len(ary)>=3,'too_few_resource_samples')
    # Child and client clocks have different origins. Pick the interval by
    # looking backward from the final child sample; boundary uncertainty is
    # approximately one sampling period, not a synchronized join timestamp.
    window=[s for s in ary if s[0]>=ary[-1][0]-d['workloadMs']]
    require(len(window)>=3,'no_workload_resources')
    third=max(1,len(window)//3)
    def phases(col):
        vals=[x[col] for x in window]
        return {'earlyMedianBytes':int(median(vals[:third])),'lateMedianBytes':int(median(vals[-third:])),
                'peakBytes':max(vals)}
    return {'workloadSamplesApprox':len(window),'memory':{'rss':phases(1),'observedHeap':phases(2)},
            'maxPendingReceiptsAtSampling':max(s[7] for s in window),
            'minAndMaxActiveMatchesAtSampling':[min(s[8] for s in window),max(s[8] for s in window)],
            'sampledEventLoopDelayP95WindowPeakMs':max(s[5] for s in window)/1000,
            'meaning':'memory observations without forced GC; no retained-memory or no-leak claim'}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('work',type=Path)
    parser.add_argument('mode',choices=MODES)
    args=parser.parse_args()
    log,trace,*_=MODES[args.mode]
    doc=terminal_run(args.work/(log+'.log'),args.mode)
    d=doc['duration']; w=doc['rounds']
    result={'qualification':'unreserved localhost TLS/PostgreSQL diagnostic only; not QA-22 reference acceptance',
            'mode':args.mode,'reducedTopology':args.mode.endswith('-32'),'topology':doc['topology'],'workloadMs':d['workloadMs'],
            'timing':verified_trace(args.work/(trace+'-timing')/'timing-v1.ndjson',doc),
            'resource':resource_scan(doc),'auditedEconomy':doc['audit'],
            'worstWaveAckP95Ms':max(x['ackP95Ms'] for x in w),
            'worstWaveWalletReadAfterClientFinalP95Ms':max(x['walletVisibleFromObservedFinalP95Ms'] for x in w),
            'controlledSuccessfulResumes':d['successfulResumes'],'unexpectedDisconnects':d['unexpectedDisconnects']}
    print(json.dumps(result,indent=2))
if __name__=='__main__':
    main()
