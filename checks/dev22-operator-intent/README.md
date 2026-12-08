# DEV-22 · exact synthetic operator intent, not mounted

```sh
node --test checks/dev22-operator-intent/intent.test.mjs
CHROMIUM=/absolute/path/to/chromium python checks/dev22-operator-intent/run.py
```

This separate local review fixture uses real Chromium and disposable numeric loopback HTTPS generated with OpenSSL. Run it through the test harness; the fixture setup pipe is private. There is no game import, hosted authorization, real queue work, database, payout, record mutation, or feature flag installed in the application. Fixture episode A has generation 12 and B has generation 5.

- The test principal with **prepare** alone cannot confirm. A **read-only** principal can look up an acceptance but cannot prepare or confirm. A test **confirmer** explicitly has prepare and confirm, not acceptance-read authority. Login uses independent disposable per-role credentials. The ephemeral session cookie is Secure, HttpOnly, SameSite Strict; it is not the game or ordinary read-only ops cookie.
- A prepared intent binds one random nonce, exact event, current block generation and exact authenticated session for 15 seconds. POST requires configured HTTPS Origin, exact numeric loopback connection/Host, bounded JSON, and applicable explicit scope. The known event must still have the same generation at confirm. A repeat with the same nonce is rejected; a second intent for the already confirmed episode cannot create another acceptance. This check is in-memory and synchronous only.
- After cancellation Escape returns focus to the trigger. Concurrent submit events send a single browser confirmation. After suppressing a real mock reply **only in the browser**, there is no blind retry; a separately authorized read-only session can query the exact prior acceptance with GET. Different event/generation or session cannot be substituted. A displayed acceptance explicitly does not report a payout.

Test limits: using in-memory synthetic authority only, 320 touch-emulated and 1280 Chromium. No durable transaction, owner lock, cross-process restart, audit store, access on existing /ops, worker handoff, SQLSTATE mapping or release approval is implied. The sequence, bounds, viewer/confirm permission boundaries and clear messages can inform an independently reviewed future wiring with durable authorization and audit.
