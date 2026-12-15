#!/usr/bin/env python3
"""Build a reproducible source-and-launcher ZIP. Never include a DB or logs."""
from hashlib import sha256
from pathlib import Path
import argparse
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from release_manifest import CHECKSUMS, METADATA, SOURCE_FILE_MAX, checksum_table, manifest_bytes
from ui_report_stamps import stamp_ui_modules

ROOT=Path(__file__).resolve().parents[2]
ROOT_FILES={
    '.gitignore','.node-version','BUILD-REPORT.md','CHANGELOG.md','README.md','START-HERE.md',
    'LICENSE','INSTALL.ru.md','render.yaml','.github/workflows/test.yml',
    'deploy/public-beta.mjs','tools/apply-upgrade.mjs','tools/split-experimental.sh',
    'tools/apply-upgrade-2.mjs','INSTALL-2.ru.md','UPGRADE-2.ru.txt',
    'tools/apply-upgrade-3.mjs','tools/make-admin-token.mjs','INSTALL-3.ru.md','UPGRADE-3.ru.txt',
    'tools/apply-upgrade-4.mjs',
    'launcher.mjs','local-launcher-instance.mjs','package.json','server.mjs','start-linux.sh','start-macos.command','start-windows.cmd',
}
SOURCE_DIRS={'accounts','backups','dist','docs','online','staging','tests','unified'}
CHECK_DIRS={'native-pg-accounts','native-pg-compact','native-pg-compact-benchmark','native-pg-n3','native-pg-n4',
            'native-protocol','ops','package','recovery-browser','local-upgrade-browser',
            'native-retention','native-pg-load-smoke','current-mobile-flow','clans-browser','ranked-browser',
            'current-controls-focus','classic-mode-matrix-browser','local-ui-preview',
            'dev22-retry-foundation','dev22-retry-readback','dev22-native-retry',
            'safe-cutover','safe-rollback','launcher-graceful','reflow-tablet','dev22-operator-intent',
            'active-orientation','frame-meter-browser','preferences-warning','current-preferences-resilience',
            'release-route-witness','current-quick-flow','dev22-actual-browser','native-blocked-profile','profile-progress-browser','ui-bundle','room-refresh-browser','paint-burst-browser','shop-collection-browser','round-exit-browser','start-response-browser','room-capacity-browser','local-static-transfer-browser','room-rules-browser','final-host-browser','room-editor-browser','feed-warning-browser','terminal-final-browser'}
EXTS={'.cjs','.css','.html','.js','.json','.md','.mjs','.py','.sh','.sql'}
EXCLUDE={'node_modules','data','data-tournament','__pycache__','.git','.codex','.agents'}
HASHED_REQUIRED={
    'docs/SPEC-1.0.md':'aafb53721b05e43bdff146d5d23732de36542138d3236a740e6b42c515c6fac5',
    'backups/original-v1.html':'2560b8ba50fa215a8a77a9f854f147f4a4ea84ab9403473d6f461b814f9d42c9',
}

def members():
    def walk(directory):
        for path in sorted(directory.iterdir()):
            if path.name in EXCLUDE or path.is_symlink(): continue
            if path.is_dir(): yield from walk(path)
            elif path.suffix in EXTS and not path.name.startswith('.'): yield path
    for name in sorted(ROOT_FILES):
        path=ROOT/name
        if not path.is_file() or path.is_symlink(): raise ValueError(f'missing root source: {name}')
        yield path
    for name in sorted(SOURCE_DIRS): yield from walk(ROOT/name)
    for name in sorted(CHECK_DIRS):
        path=ROOT/'checks'/name
        if path.is_dir() and not path.is_symlink(): yield from walk(path)

def create(destination):
    for path, digest in HASHED_REQUIRED.items():
        if sha256((ROOT/path).read_bytes()).hexdigest()!=digest: raise ValueError(f'unexpected immutable source: {path}')
    files={}
    for file in sorted(members(), key=lambda p:p.relative_to(ROOT).as_posix()):
        name=file.relative_to(ROOT).as_posix()
        data=file.read_bytes()
        if len(data)>SOURCE_FILE_MAX: raise ValueError(f'oversized source: {name}')
        files[name]=(data,0o755 if file.stat().st_mode&0o111 else 0o644)
    stamp_ui_modules(files)
    sources=len(files)
    files[METADATA]=(manifest_bytes(files),0o644)
    files[CHECKSUMS]=(checksum_table(files),0o644)
    with ZipFile(destination,'x',ZIP_DEFLATED,compresslevel=8) as archive:
        for name,(data,mode) in sorted(files.items()):
            info=ZipInfo('Snake-io/'+name,(2026,12,5,0,0,0))
            info.create_system=3
            info.compress_type=ZIP_DEFLATED
            info.external_attr=(0o100000|mode)<<16
            archive.writestr(info,data,compresslevel=8)
    print(f'{sha256(destination.read_bytes()).hexdigest()}  {sources} source entries and release metadata')

if __name__=='__main__':
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument('destination',type=Path)
    create(args.parse_args().destination)
