# DEV-22 · review-only retry readback mock

```sh
node --test checks/dev22-retry-readback/queue-disposition.test.mjs \
  checks/dev22-retry-readback/queue-retry-readback-model.test.mjs
CHROMIUM=/absolute/path/to/chromium python checks/dev22-retry-readback/run.py
```

These fixtures are not imported by the game and do not install a retry button or route on the current ops panel. The only server is a short-lived numeric-loopback static reader, enabled by the exact mock CLI flag. It runs the recovered pure Node projector over predefined fictional cases and sends redacted presentation keys. There is no DB, HTTP action, permission effect, real match, or user information. Its CSP prohibits both connections and form actions. The in-browser “submission” is an in-memory simulation only.

The command readback and current queue disposition are deliberately independent: accepted now, accepted earlier, known rejection, and unavailable confirmation are not interchangeable. An accepted historical command can coexist with a now blocked event. A still queued event does not prove that an ambiguous request was accepted. No wording says the wallet changed. The lost-response example lets the operator explicitly read synthetic confirmation without sending or replaying a command.

The actual Chromium proof at 320 and 1280 px checks all six cases, small viewport layout, initial Cancel focus, Escape return focus, result heading focus, repeated keyboard/reentrant submissions, and no extra action after response loss. Only the four static same-origin assets (and optional favicon) are requested with GET. This is not a service, production retry acceptance, real mobile/Safari test, or a recommendation to expose writes. Authorization, idempotency, durable audited retry, and independent event readback remain a separate reviewed application step.
