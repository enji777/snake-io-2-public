# Settings feedback after a browser storage failure

Run `CHROMIUM=/absolute/path/to/chromium python checks/preferences-warning/run.py`. Real Chromium opens four isolated synthetic profiles: normal, one-time malformed JSON, own settings read denied, own settings write denied, followed by a permitted retry. Each toggle remains usable; nothing admits a player or touches a live account/game. No physical-device scope.
