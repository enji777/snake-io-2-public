"""Source stamps that travel with the executing client and motion modules."""
from hashlib import sha256
import re

FILES = {
    'online/public/client.js': b'const TRAINING_REPORT_UI_BUILD=',
    'online/public/motion.js': b'export const TRAINING_REPORT_MOTION_BUILD=',
}
DOMAIN = b'snake-ui-module-v1\0'
PLACEHOLDER = b'unpublished'


def stamp_module(path, raw):
    prefix = FILES[path]
    pattern = re.compile(rb"(?m)^" + re.escape(prefix) + rb"('(?:unpublished|[0-9a-f]{16})');$")
    matches = list(pattern.finditer(raw))
    if len(matches) != 1 or raw.count(prefix) != 1:
        raise ValueError(f'Invalid UI module stamp: {path}')
    start, end = matches[0].span(1)
    normalized = raw[:start] + b"'" + PLACEHOLDER + b"'" + raw[end:]
    digest = sha256(DOMAIN + path.encode('ascii') + b'\0' + normalized).hexdigest()[:16]
    return raw[:start] + b"'" + digest.encode('ascii') + b"'" + raw[end:]


def stamp_ui_modules(files):
    for path in FILES:
        raw, mode = files[path]
        files[path] = (stamp_module(path, raw), mode)


def verify_ui_stamps(root):
    modules = {path: (root / path).read_bytes() for path in FILES}
    # Archives predating this reporting feature don't contain either token.
    if not any(FILES[path] in raw for path, raw in modules.items()):
        return
    for path, raw in modules.items():
        if stamp_module(path, raw) != raw:
            raise ValueError(f'UI module stamp mismatch: {path}')
