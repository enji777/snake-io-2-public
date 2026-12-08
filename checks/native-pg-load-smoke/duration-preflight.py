"""Read-only inventory: never certify a shared or unknown host as dedicated."""
import argparse
import json
import os
from pathlib import Path
import platform
import shutil

def safe_read(path):
    try:return path.read_text().strip()[:4096]
    except OSError:return None

def one(cg,name):
    return safe_read(cg/name)

def quota(value):
    if not value:return None
    parts=value.split()
    if len(parts)!=2 or not all(x.isascii() and x.isdigit() for x in parts):return None
    a,b=map(int,parts)
    if a<=0 or b<=0:return None
    return round(a/b,3)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--reference',action='store_true',help='refuse unless independently reviewed')
    cfg=parser.parse_args()
    base=Path('/sys/fs/cgroup')
    path=safe_read(Path('/proc/self/cgroup')) or ''
    own=next((x[3:] for x in path.splitlines() if x.startswith('0::/')),None)
    group=base/(own.lstrip('/') if own else '')
    if not group.resolve().is_relative_to(base.resolve()):group=base
    scope=platform.system()
    cpu=quota(one(group,'cpu.max'))
    raw_memory=one(group,'memory.max')
    memory=int(raw_memory) if raw_memory and raw_memory.isascii() and raw_memory.isdigit() else None
    cpuset=one(group,'cpuset.cpus.effective')
    report={
        'os':scope,'visibleLogicalCpus':os.cpu_count(),
        'finiteCgroupCpuQuotaCpus':cpu,'finiteCgroupMemoryBytes':memory,
        'cgroupCpuSetObserved':bool(cpuset),'tcInstalled':bool(shutil.which('tc')),
        'referenceRequirements':{
            'linux':scope=='Linux','visibleQuotaAtLeast2':cpu is not None and cpu>=2,
            'visibleLimitAtLeast4GiB':memory is not None and memory>=4*1024**3,
            'dedicatedResourcesIndependentlyVerified':False,
            'separatelyBudgetedPostgresIndependentlyVerified':False,
            'actualKernelNetworkProfileVerified':False},
        'referenceAccepted':False,
        'meaning':'inventory only; quota/cpuset do not prove exclusive resources and tc presence does not prove a usable network profile'}
    print(json.dumps(report,indent=2))
    if cfg.reference:raise SystemExit(1)

if __name__=='__main__':main()
