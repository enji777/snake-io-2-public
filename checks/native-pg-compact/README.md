# Native HTTPS/PostgreSQL compact snapshot browser acceptance

From this repository root, install locked fixture dependencies and supply a local Chromium executable:

```sh
npm ci --prefix accounts/postgres-lab
CHROMIUM=/absolute/path/to/chromium python checks/native-pg-compact/run.py
```

This launches disposable loopback-only PG children, a local certificate, and Chromium 390 px touch emulation with 1280 px desktop. Account controls stay at default; compact wire must remain off without explicit fixture opt-in and its assets cannot be read before the game gate. No production service or database is used.

The first timed round compares fully decoded active snapshots by tick from a true compact browser and true legacy peer, then compares their canonical final and each wallet. The observer passively clones SSE responses. It measures matched snapshot SSE frame bytes only, not TLS/TCP traffic, player-level p95, or a reference load run.

The second round substitutes one malformed snapshot **in the chosen test browser**, without changing the server or the legacy peer. The app must reconnect with the same seat and bearer, omit the compact header, accept a real trusted touch control and receive its SSE input acknowledgement. Both clients must see the same final. The PostgreSQL audit requires two settled receipts and exactly four +10 entries over both rounds. No credentials, room IDs, or payloads are exported.

## Eight long snakes in the signed native browser room

`CHROMIUM=/absolute/path/to/chromium python checks/native-pg-compact/eight-mixed.py`
runs both arenas with actual HTTPS/PostgreSQL and eight browsers in one room,
half legacy and half compact. The fixture hash-checks the actual game module
and fixed orbit scene. It fixes a geometry and maintains that orbit through
scripted turns in the otherwise real simulation. It does not modify match
phase, rewards, collisions, or serialize any snapshots by hand.
One compact browser sees the intentionally malformed frame and resumes the
same seat in JSON. Another really reloads and resumes the original seat in V3.
Both submit real inputs with server acknowledgements; their accepted sequence
is tested, not a held direction against the scripted orbit. Stable peers must
decode identical 8×108 snapshots on paired ticks, all eight render the same
final, and real SQL records one final and eight rewards of +10 on each arena.
Raw trace contains only counts, matched SSE entity bytes and proof booleans.
This short local fixture does not establish N1/N2, renderer smoothness, full
TLS/TCP/IP cost, physical devices, or long-term host capacity.

After the final, two stable observers (one legacy JSON and one V3) also
verify the same result and host reconnect notice during an actual short
host stream loss, then the unchanged result and same host seat after
return. The SQL audit still requires the same single receipt and eight
awards; there is no replay or additional match.
