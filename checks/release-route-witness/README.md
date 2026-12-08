# Release route witness · selected bytes behind a local native HTTPS gate

This check runs only against a fresh owned SQLite stage created by the real
app factory on an ephemeral numeric loopback listener. It accepts no host,
port, URL, credentials, archive or manifest from command-line or environment
arguments. Node 24 and OpenSSL are required. From this directory:

    NODE=$(command -v node)
    TMPDIR_OWNED=$(mktemp -d)
    env -i PATH="$(dirname "$NODE"):/usr/bin:/bin" TMPDIR="$TMPDIR_OWNED" LANG=C LC_ALL=C TZ=UTC \
      timeout --signal=TERM --kill-after=5s 45s "$NODE" run.mjs --owned-local-release-route-witness
    rmdir "$TMPDIR_OWNED"

Without the exact opt-in flag the runner is inert. All positive expectations
are computed before HTTP from the candidate's actual route files and generated
default unified HTML. They are not sourced from observed HTTP headers or body.
The witness tests 16 fixed routes: main page, offline and profile documents,
profile/client/shell assets and selected rendering, recovery, audio,
and tutorial modules. It checks correct content type, no compressed or partial
representation, explicit no-store policy and exact received SHA-256.
The witness does not infer a deploy's identity from liveness, names or
a response status.

- The public health route is recorded as liveness only. Before authentication,
  the real gate shows its local access form and all 15 other selected
  assets deny anonymous requests. A wrong code must not set any cookie. A
  good code may yield only the exact root 303 and one correctly secured stage
  cookie; subsequent GETs explicitly use fixed authorized routes, never
  extracted page links or redirect destinations.
- Fault injection replaces **one selected response's bytes** with a controlled
  stale surrogate in the same real local stage. Liveness remains HTTP 200,
  gate authentication works and the client script still returns HTTP 200,
  but the witness rejects that scenario as a mismatch. This is not a
  comparison of historical or deployed builds.
- A separate test-only local HTTPS port intentionally shares the same
  certificate. When the real successful gate redirect is changed in flight
  to that other origin, it is rejected and the other listener sees **zero**
  requests. Absolute or protocol-relative path input and credentials on
  other request routes are rejected before constructing a request. The
  client waits for exact TLS peer certificate, address and port before
  sending even the HTTP headers. Neither credentials, cookie values, URLs,
  downloaded bodies nor private paths appear in the evidence.

The fixture uses no real/hosted assets, no deployed credentials or network
outside local loopback. Matching fixed routes is a selected-artifact witness,
not release readiness, gameplay, DB/worker acceptance, browser/CDN cache
behavior, a rollback, authorization to deploy, or proof of a server already
updated. A production release still needs independently authorized deploy
identity and smoke/rollback checks in the real target environment.
