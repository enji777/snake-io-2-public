"""Reproducible release manifest and offline verification. Not a signature."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
import json
import re
import stat
from zipfile import ZipFile

FORMAT = 'snake-local-release-v1'
METADATA = 'RELEASE-MANIFEST.json'
CHECKSUMS = 'CHECKSUMS.sha256'
PREFIX = 'Snake-io/'
SOURCE_FILE_MAX = 4 * 1024 * 1024
ZIP_MAX = 32 * 1024 * 1024
MAX_FILES = 1500
SAFE_PATH = re.compile(r'[A-Za-z0-9._/-]{1,250}')

def require(condition, message):
    if not condition:
        raise ValueError(message)

def checksum(data):
    return sha256(data).hexdigest()

def checksum_table(files):
    return ''.join(f'{checksum(data)}  {name}\n' for name,(data,_) in sorted(files.items())).encode()

def one_value(data, path, pattern):
    hits = re.findall(pattern, data[path][0].decode('utf-8'), re.M)
    require(len(hits) == 1, f'cannot identify version: {path}')
    return hits[0]

def manifest_bytes(files):
    package = json.loads(files['package.json'][0])
    tested = files['.node-version'][0].decode().strip()
    require(re.fullmatch(r'\d+\.\d+\.\d+', tested), 'invalid pinned runtime')
    protocol = one_value(files, 'online/public/client.js', r"""const admissionProtocol=\{'X-Snake-Protocol':'(\d+)'\}""")
    rule = one_value(files, 'online/server.mjs', r"""rulesVersion:'([\w-]+)'""")
    def version(path, symbol):
        return one_value(files, path, rf"""^export const {symbol}='([\w-]+)';$""")
    catalog = 'online/public/skins.js'
    migrations = [{'path':name,'sha256':checksum(data)} for name,(data,_) in sorted(files.items())
                  if name.startswith('accounts/postgres-lab/') and name.endswith('.sql') and name.count('/') == 2]
    require(bool(migrations), 'missing PostgreSQL migration sources')
    # The source ID covers every packaged source byte and executable bit,
    # including documented tests, but excludes both generated metadata files.
    source = ''.join(f'{mode:o} {checksum(data)}  {name}\n'
                     for name,(data,mode) in sorted(files.items())).encode()
    report = {
        'schema':FORMAT, 'application':{'name':package['name'],'version':package['version']},
        'sourceId':'sha256:'+checksum(source), 'node':{'minimum':package['engines']['node'],'pinned':tested},
        'protocol':{'admission':int(protocol),'defaultSnapshots':'json-sse',
                    'optInSnapshots':[version('online/public/snapshot-wire-v2.js','COMPACT_SNAPSHOT_V2'),
                                      version('online/public/snapshot-wire-v3.js','COMPACT_SNAPSHOT_V3')]},
        'rules':rule,
        'economy':{'standardLocalProfile':version('accounts/account-economy-profile.mjs','DEMO_ACCOUNT_PROFILE'),
                   'optInPostgresProfile':version('accounts/account-economy-profile.mjs','PUBLIC_ACCOUNT_PROFILE'),
                   'dailyRewardPolicy':version('accounts/economy-policy.mjs','DAILY_REWARD_POLICY')},
        'catalog':{'path':catalog,'version':'sha256:'+checksum(files[catalog][0])},
        'postgresSourceFiles':migrations, 'postgresSourcesAutoApplied':False,
        'sourceFileCount':len(files), 'checksumsFile':CHECKSUMS,
    }
    return (json.dumps(report,indent=2,ensure_ascii=False)+'\n').encode()

def verified_zip(path):
    path = Path(path)
    require(path.is_file() and path.stat().st_size <= ZIP_MAX, 'invalid release archive size')
    entries, seen, total = {}, set(), 0
    with ZipFile(path) as archive:
        infos = archive.infolist()
        require(0 < len(infos) <= MAX_FILES, 'invalid release entry count')
        for info in infos:
            raw = info.filename
            require(raw.startswith(PREFIX), 'invalid release archive root')
            name = raw[len(PREFIX):]
            parts = name.split('/')
            require(SAFE_PATH.fullmatch(name) and all(p not in ('','.','..') for p in parts), 'invalid release member name')
            require(name.casefold() not in seen, 'duplicate release member')
            seen.add(name.casefold())
            mode = info.external_attr >> 16
            perm = stat.S_IMODE(mode)
            require(info.create_system == 3 and stat.S_ISREG(mode) and perm in (0o644,0o755)
                    and (not info.flag_bits & 1), 'invalid release file type/mode')
            require(0 <= info.file_size <= SOURCE_FILE_MAX, 'oversize release member')
            total += info.file_size
            require(total <= ZIP_MAX, 'oversize uncompressed release')
            entries[name] = (archive.read(info),perm)
    require(CHECKSUMS in entries and METADATA in entries, 'missing release metadata')
    require(entries[CHECKSUMS][1] == entries[METADATA][1] == 0o644, 'invalid metadata mode')
    files = {k:v for k,v in entries.items() if k != CHECKSUMS}
    require(checksum_table(files) == entries[CHECKSUMS][0], 'archive checksums do not match')
    source = {k:v for k,v in files.items() if k != METADATA}
    require(manifest_bytes(source) == entries[METADATA][0], 'build manifest does not match the archive')
    return entries, json.loads(entries[METADATA][0])

def write_verified(entries, empty_folder):
    require(empty_folder.is_dir() and not any(empty_folder.iterdir()), 'extraction requires an empty directory')
    for name,(data,mode) in entries.items():
        dest = empty_folder.joinpath(*PurePosixPath(name).parts)
        dest.parent.mkdir(parents=True,exist_ok=True)
        with dest.open('xb') as f:
            f.write(data)
        dest.chmod(mode)

if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Verify and show the manifest without starting the game')
    parser.add_argument('archive',type=Path)
    args = parser.parse_args()
    _,report = verified_zip(args.archive)
    print(json.dumps(report,indent=2,ensure_ascii=False))
