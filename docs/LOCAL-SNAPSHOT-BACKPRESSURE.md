# Slow recipient policy

Both ordinary JSON and optional compact SSE respect the Node response's
existing high-water/drain signal. A write that returned false is already
queued by Node. Subsequent snapshots and heartbeat proofs are not queued
while it remains blocked. Only the current whole snapshot is offered once
writable; no queue of past snapshots is added. Healthy clients still get
their usual update cadence. The existing byte-based cutoff and server
heartbeat deadline remain in force. This does not claim that a kernel or
proxy buffer is empty when Node becomes writable.

A paid final is persisted before any publication. When the initial final
delivery is pending, the game records which live streams have already
been offered it and provides a remaining bounded opportunity on stalled
streams, rather than repeatedly sending it to the healthy peers during
graceful drain. An offered frame is not an end-to-end acknowledgment; a
closed stream may still miss the frame. Durable history and payout
remain independent. The same heartbeat cutoff and configured shutdown
deadline bound the wait.

The loopback integration injects one owned Node writer's backpressure
signal so HTTP clients can observe deterministic skip/resume and the same
durable final. It is not a WAN packet shaping measurement.
