# DEV-23: exact bytes for full-size snapshot shapes (local fixture)

Run from the candidate's root with Node 24 and OpenSSL:

```sh
node checks/native-pg-compact-benchmark/measure-https.mjs > compact-byte-evidence.json
```

This does not need PostgreSQL, a running game app, remote network access,
accounts or a staging code. The name identifies the development block the
harness complements, not the environment it modifies. It creates a temporary
certificate for `127.0.0.1`, starts a short-lived HTTPS listener on that literal
address, pins its certificate on the client and cleans up on exit. Neither the
server address nor the cases are configurable from the shell.

`long-scene-108.mjs` is the byte-identical archived `orbit-grid-108-v1`
fixture (SHA-256 `e3ce0464b54870cc0c9c11ccedd25a73d33dd2b1506620d9d354fd136d0fe92c`).
It feeds the production simulation and encoder: Night and Ice, 2 and 8
live unshielded seats, each body always 108 points, 35 fruit, 125 successive
full snapshots per case. The runner supplies deterministic synthetic seat IDs
of the same length as the game's normal IDs; seed, motion and existing snapshot
fields are unchanged. Exactly the same frames go through the two branches of
the production SSE line builder (`makeSnapshotLines`). Every pair is verified
after actual TLS receipt: independent V3 decoding must equal full legacy JSON
and all long bodies must use delta mode. A separate intentionally
non-representable precision check confirms that an offered V3 yields the exact
whole legacy entity, rather than rounding or producing mixed fields. It is not
included in the four normal scene measurements.

The script reports three distinct accounting levels:

- **Snapshot JSON body:** UTF-8 bytes for each received JSON object only.
- **SSE entity:** actual received JSON plus SSE event/data framing.
- **Decrypted HTTP/1.1 response:** actual entity plus headers and chunk
  framing, measured separately. The runner parses the raw decrypted
  chunks and verifies their payload equals the parsed HTTP entity.
  Chunk grouping can vary with platform/runtime/socket buffering.

These are unpaced finite responses. A bucket of 25 model snapshots represents
one model-time second at the selected cadence; it is **not** observed
wall-clock traffic. This is not a full app request or protocol negotiation,
and does not include TLS record overhead, TCP/IP, requests, retransmissions,
browser, renderer/server CPU, actual bandwidth, hosting charges or release
acceptance. Legacy is the ordinary wire format of this same candidate, not an
old deployed build. No secrets, certificates or match payloads are written to
the result; only sizes, synthetic parameters and SHA-256 fingerprints of SSE
entities.

## Paced loopback receive-time measurements

```sh
node checks/native-pg-compact-benchmark/measure-https.mjs --paced > paced-compact-evidence.json
```

This optional mode sends the exact same 125 frames at nominal 40 ms
intervals without catching up missed writes in bursts. For each scene, two
or eight independent TLS receivers per format measure **their own** complete
one-second receive windows; both formats run concurrently. The final receive
timestamp bounds the last window: an EOF delay does not make it complete.
The report includes raw window sizes, wall elapsed time and the maximum
recipient p95 for each arena and format. The value is not a pooled traffic
percentile across clients, nor the older 25-frame normalized model bucket.

Every HTTPS recipient independently verifies the same ordered frame history
and its format's entity digest. The unsupported precision input still
falls back to a complete legacy frame. Compare paced and unpaced digests to
ensure pacing has not changed the actual payload. The worst-case document's
per-recipient target applies to these received stream-body numbers only as a
local calibration: no production app gate, packet loss, TLS/IP wire overhead,
dedicated reference host or multi-minute duration has been modeled.

## Complete-event arrival

Both modes now record the outer HTTP version and content encoding (missing
encoding means identity), time between **complete** received snapshot events,
and counts of gaps over 120 ms and event pairs arriving within 5 ms. The
first complete event does not create an interval; heartbeat and partial
events do not count. The parser sees decoded entity bytes and reports only
aggregate timing/size/hints, never event payloads, cookies or headers other
than the two allowlisted fields. Buffering and client scheduling can both
cluster observations, so the counts cannot diagnose cause on their own.
Unpaced measurements deliberately send back-to-back and are not an ingress
latency budget. The focused tests additionally contrast evenly spaced
traffic with deliberately grouped writes.

The game asks intermediaries not to transform SSE and requests unbuffered
proxy forwarding. A future, separately approved one-match target check
must verify the actual last-hop HTTP version, content encoding, and
complete-event gaps/bursts for ordinary and V3 streams alike. Smaller
events alone do not prove timely delivery.

### Pair offers with receipts in the same process

The paced fixture pairs each verified frame's JS offer and complete
receipt by ordinal, using the same monotonic clock. For long receipt
gaps it counts whether the producer itself had a gap over 120 ms
or was still offering updates closer together. It records write
backpressure and the write callback where available. A callback is
not an acknowledgement from the browser or a wire timestamp.
Delays after the offer may combine Node buffering, TLS, loopback and
receiver/event-loop scheduling; this witness does not identify which.
The game frames are generated before this phase, so the benchmark
does not measure live simulation or encoding cost. No trace IDs,
timestamps tied to user sessions, or payloads are exported.

Each paced recipient also lists the observation **before the terminal
snapshot**, to isolate any effect of the finite witness's close boundary.
Use a matched short control to separate the final offer from HTTP close:

```sh
node checks/native-pg-compact-benchmark/measure-https.mjs --paced --defer-close
```

This defers `end()` by 200 ms, adds no snapshot or bytes of payload,
and still closes measurement at the last complete snapshot, not EOF.
A finite-witness close effect is not evidence that an ongoing match has
the same delivery pattern, and is not a request to change live shutdown
or keep a provider connection open beyond its limits.

One local paired sample with eight 108-point snakes showed that the
V3 gaps above 120 ms occurred only at the terminal snapshot of all
eight receivers per arena. The maximums were 777.8/727.0 ms with immediate
close (Night/Ice), versus 43.7/48.1 ms before the terminal snapshot.
With the deferred-close control the maximums were 104.7/59.7 ms and
no receiver exceeded 120 ms. These are sample observations, not a
guarantee; the two runs are successive and timing is not controlled
outside the fixture. The observation prevents treating a finite-run
teardown tail as an ongoing match or ingress failure.
