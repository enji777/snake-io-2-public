# Optional compact transport in the owned native PostgreSQL lab

`openOwnedPostgresStagingLab({ ..., compact: true })` allows a signed and direct loopback TLS request to opt in to `deltas8-v3`. Ordinary browsing, an unmarked request, a mismatched origin, a proxy header, repeated format parameters and a duplicated negotiation header do not turn it on. The live launchers and stock accounts do not gain any new modes or scripts. The special wide training room continues using its original wire format.

After passing the ordinary game gate, use `/?wire=deltas8-v3` for the one optional client; without the query the same room and code are usable by the legacy client. The client requests the new format only on its SSE stream, using the existing `x-snake-snapshot` header. The snapshot is still server-authoritative, the wire codec is stateless, and a bad compact frame causes the client to retry the same seat on ordinary JSON. No changes were made to physics, payout policy or clock rate.

Run the suite `npm test` and the isolated native `node --test accounts/postgres-lab/owned-staging-ops.test.mjs` after installing the locked dev dependencies. The native test checks the default off and exact gated assets, then reads both streams in one paid round. It checks matching full decoded frames at the same tick, an identical final, same match under account logout, and one payout each. Use the independent Chromium and byte-count checks for acceptance. Their loopback traffic does not establish phone hardware performance, network impairment tolerance, host throughput, or cloud spend.

## Closed PostgreSQL launcher candidate

The separate optional loopback-proxied launcher now also supports explicit
`SNAKE_SNAPSHOT_WIRE=deltas8-v3`. Its default remains legacy and existing
Render startup is not changed. The closed gate, exact public Host and
same-origin request checks precede any V3 assets or stream. See
[optional launcher configuration](README.md#компактные-игровые-снимки-только-явное-закрытое-включение).

The mixed signed test goes through a real local HTTPS reverse proxy and
the closed launcher with disposable PostgreSQL. At paired ticks, the V3
client decodes exactly the same snapshot as its ordinary peer. Both
receive the same timed final and only the eligible signed account is
paid once. A replacement with the flag absent uses regular JSON even
if it receives an old V3 offer. This is separate from the deterministic
8×108 byte fixture (125 snapshots per arena): Night SSE entity
1,734,918 → 554,334 bytes (68.05% smaller); Ice 1,760,484 → 579,900
(67.06% smaller). Those include SSE framing, not TLS/IP overhead or
real-world cellular traffic.
