# Quick: confirmation of a lost admission response

- A compatible browser generates a new 32-byte random proof per explicit
  Quick admission and sends it as `X-Snake-Quick-Attempt` on `POST /room`.
  It keeps the proof only in the current page's memory, for at most 25 seconds.
  Old clients do not send this header. Do not put its value in logs,
  analytics, snapshots, a URL, or durable storage.
- The user can explicitly check an unconfirmed response. Same-origin
  `POST /quick-admission` with that header and an empty JSON object only
  queries the original admission. It never allocates a room or successor seat.
  An unknown proof returns 404; a cancelled, expired or claimed seat returns
  409. An older server that lacks the route cannot create a new room as fallback.
- The same original seat and its scoped cookie can be returned only before
  its first game stream or ordinary session resume, within the original
  seat lease. A confirmation does not extend the lease or rotate control.
  After the seat is claimed, established reload/resume is the only path.
- Records store a hash and IDs, not account data, raw proofs or tokens. They
  are bounded to 1024 per instance and expire after 75 seconds regardless of
  access. They do not survive restart or a different instance; no guarantee
  is made that an unconfirmed request never committed. The initial operation
  and check routes keep existing gates and admission rate limits.
- Tests use owned loopback and disposable accounts. No publicly hosted
  configuration or game rules are changed by this patch.
