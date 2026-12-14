# Account screen recovery in Chromium
Run `python checks/profile-progress-browser/reconnect.py` and
`python checks/profile-progress-browser/name-draft.py` with Python Playwright,
Node 24 and a compatible Chromium. Set `CHROMIUM` to an installed executable
when a Playwright Chromium is not installed. Both scripts start a loopback-only
server and a disposable SQLite database. They open no production URL.

An optional positional path supplies a known unpatched source checkout for
baseline demonstrations. Without it, the scripts run only candidate assertions.
The network-return signal is injected; 390 CSS px is Chromium mobile emulation,
not a physical phone.

Run `foreground-read.py` and `leaderboard-stale.py` with the same CHROMIUM
setting. They use local disposable profiles and synthetic board responses.
The former holds a valid lobby profile response, sends the three ways a
tab can return, then verifies one foreground GET and a fresh reconnect
after actual logout. The held response cannot restore the departed
account. The latter holds on to verified rows when refreshing the same
filters fails, checks the visible stale-result notice, and ensures that
switching periods cannot display rows from the other period. A successful
keyboard/touch retry restores the selected filter focus.

`leaderboard-return.py` checks Chromium and WebKit at 320/390 px: a
held read is retired when the page is parked; one foreground fetch can
finish immediately, and an artificially late old reply cannot repaint
the table. Set CHROMIUM and QA_WEBKIT; the background signal is injected.

`history-return.py` holds a history arena read across a synthetic tab
suspension, verifies that confirmed rows stay in place, then explicitly
retries the arena and ignores a late response from the parked page.
Run with CHROMIUM and QA_WEBKIT executables.
