# QA-23. Local upgrade, restart and code rollback

Run from the *unpacked, manifest-bearing current candidate* (not the mutable development checkout):

```sh
CHROMIUM_PATH=/absolute/path/to/chromium python checks/local-upgrade-browser/run.py \
  --owned-local-upgrade /absolute/path/to/extracted/verified/previous/local/reference
```

The previous local reference is the verified SQLite Copy Preflight checkpoint. The harness independently verifies each package member that it uses before copying, starts two synthetic accounts with different purchased and equipped skins and runs a real ordinary timed match. It gracefully stops, copies its entire synthetic SQLite data directory, launches current code and signs both accounts in from fresh contexts. It then stops again and loads the same data copy under the earlier code. The nominal port must become unavailable after every shutdown; neither the prior source nor external services are written to.

Observed actual Chromium proof: both accounts, equipped cosmetics, balances and exactly one settled award/history row each survive upgrade and downgrade. This is a local compatible schema pair. It does not certify ordinary launch on Windows/macOS, rollback across arbitrary migrations, or any public host changes.
