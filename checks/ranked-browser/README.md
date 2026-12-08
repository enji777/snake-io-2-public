# Ranked admission browser witness

Run on a writable localhost environment with Node 24, Python Playwright, and
Chromium:

    CHROMIUM=/absolute/path/to/chromium PYTHONDONTWRITEBYTECODE=1 \
      python3 checks/ranked-browser/run.py

The game uses a temporary SQLite database and real cookie-based sign-in.
Only the ranked eligibility/rating measurements and ranked start callback
are synthetic. Clock steps use the fixture's stdin, not an HTTP endpoint.
The fixture binds numeric loopback and the browser blocks other origins.
The witness does not cover ranked gameplay, PostgreSQL, actual hardware,
or hosted environments.

For the live-arena block, run the same command with
`checks/ranked-browser/live.py`. It plays one real loopback ranked game in
Chromium with 320 px emulated touch and a 1280 px keyboard client, observes
cloned native SSE and acknowledged steering on both streams, then confirms
a forfeit and reads both mirrored rated finals. The live fixture uses a
controlled in-memory ledger; this is not database durability, deployed
transport, or a physical-device check.
