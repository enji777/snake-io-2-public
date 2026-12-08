# QA-22 / N3: Chromium, PostgreSQL, native HTTPS and actual local TCP cuts

From the repository root, with Node 24, OpenSSL, Python Playwright, and a local Chromium executable:

```sh
npm ci --prefix accounts/postgres-lab
CHROMIUM=/absolute/path/to/chromium python checks/native-pg-n3/run.py
# Or --case dual5, --case single15, --case expiry70.
```

All cases take approximately 100–115 seconds. Each case creates a new native PostgreSQL child, its own synthetic schema and two signed accounts. A dedicated CONNECT-only loopback tunnel for each browser accepts only the predetermined local fixture origin. It forwards opaque TLS: no rewrite of origin, authority, cookies, or body; no TLS termination at the proxy. The game server is its native signed HTTPS fixture, unmodified. Chromium is restricted to that one origin. For each cut the test destroys both directions of all affected TCP tunnels, stops listening on the original proxy port, independently verifies connection refusal and browser fetch failure, and rebinds that same port after real elapsed time. The unaffected browser can still reach this game server through its own tunnel. This is a true TCP disconnect in a local fixture, not an HTTP error envelope or a timer mock.

- **5 seconds, both browsers:** offline UI, inactive boost, original game and saved seat; reconnect without a join or explicit seat refresh; identical rendered finals.
- **15 seconds, one browser:** unaffected browser finishes during the outage; disconnected browser rejoins its original seat without a new admission and sees the identical final after transport resumes.
- **70 seconds, one browser:** affected browser leaves the arena with a clear message before transport comes back and drops its saved room locator. When transport returns, the harness sends one intentional old-seat resume request while the original signed 75 s resume cookie is still present, requiring the server to reject it with 401. For more than one maximum retry interval after transport returns, there is no automatic new join, resume, or stream. The unaffected peer sees a stable final.

Each case audits one settled match receipt and exactly one +10 ledger entry for each account, even after reconnect/expiry. No credentials, seats, room codes, or final payloads appear in the report. The 390 CSS px run is Chromium touch emulation, not real Safari or hardware. Does not establish Wi‑Fi/mobile-network coverage, delay/loss/bandwidth rates, public load budgets, or full QA‑22.
