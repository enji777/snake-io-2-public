# Local browser bundle/protocol compatibility

Use a restored verified 12:33 local backup (SQLite Copy Preflight checkpoint) and the current local candidate. Run:

```sh
CHROMIUM_PATH=/absolute/path/to/chromium python checks/native-protocol/run.py \
  /absolute/candidate /absolute/prior-local-candidate --slot-approved
```

With Python Playwright, the harness runs two actual Chromium tabs on one disposable loopback HTTP/SQLite game server. It verifies the asset bodies each browser received. The known older gameplay graph is served only to one test tab; the old and current clients are separately exercised as host and invitee. Both keep their original seats and see the same visible final. This is the verified earlier local bundle, not a claim about a specific previously deployed release or about HTTP cache, account migration, or a live stand.

The test separately intercepts an ordinary join and start and submits a synthetic unsupported marker, verifying the real 409 `client_upgrade_required` and manual refresh UI without mutating seat, navigation or cookies. A distinct fixture-only 503 while waiting verifies the maintenance hint is replaced when a later explicit start is accepted. A third run checks backward-compatible absent marker, a simulation of that wire contract only, not a simulation of a different previously deployed network.
