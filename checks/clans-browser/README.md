# Local clans browser check

From the checkout, with Node 24, Python Playwright, and a Chromium executable:

    CHROMIUM=/absolute/path/to/chromium PYTHONDONTWRITEBYTECODE=1 \
      python3 checks/clans-browser/run.py

Runs the unified server on numeric loopback only, with disposable synthetic
accounts and a temporary SQLite database. Uses the player-facing profile on
an emulated 320 px viewport and the standalone desktop profile. It is not a
physical-device, hosted, PostgreSQL, or production-readiness check.

Use the same command with `checks/clans-browser/roster.py` for the
roster-management block. It uses three synthetic users. A touch owner
cancels then explicitly confirms leadership transfer; the former leader
keeps ordinary membership. The new leader uses the desktop profile to
cancel and confirm member removal. The witness checks request counts,
rendered role controls, wallet/history invariance, and durable membership
through a separate process restart.


## Inbox and roster

Run `CHROMIUM=/absolute/path/to/chromium python checks/clans-browser/inbox-roster.py` from the checkout.
Set `SNAKE_QA_ENGINE=webkit` and provide its executable instead to exercise WebKit. The short loopback check covers two synthetic clan owners, their invitee, a 320 CSS px embedded profile, inbox navigation and focus, one explicit accept and a read-only roster filter. No actual player or hosted service is involved. The feature remains off without the local opt-in.
