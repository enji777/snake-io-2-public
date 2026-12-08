# Release evidence classifier (offline)

Bind the acceptance packet to exactly one candidate **archive SHA-256**. The tool reads a small local JSON file only. It never authenticates, changes code, opens a service, creates a release, or approves deployment.

```sh
node checks/package/release-evidence.mjs --empty <candidate-archive-sha256> > local-evidence.json
node checks/package/release-evidence.mjs --verify <candidate-archive-sha256> local-evidence.json
node --test checks/package/release-evidence.test.mjs
```

A witness is exactly `{ "gate": "...", "build": "64 lowercase hex characters", "scope": "...", "status": "pass", "proof": "64 lowercase hex characters" }`. Use the real candidate archive SHA for `build`, and the checksum of an independently inspected, sanitized proof document for `proof`. The output lists required gate IDs and proven scope names. A declared `pass` without a proof digest is rejected; for `fail`, `partial` or `missing`, the proof may be null. Duplicate gates, unknown schemas, malformed input, and contradictory candidate envelope SHA must be corrected rather than ignored. Do not copy previous-run proof to a different candidate, or place tokens, credentials, personal information or raw traces inside this packet.

Exit 1 is **hold**: missing/partial/failed, stale candidate, or insufficient scope. The required actual-device / kernel-network / reserved-reference results are not satisfied by emulation / application-delay / short unreserved smoke. Exit 2 is malformed or unavailable input. Exit 0 means only **human-review-required**, even when every witness declares pass. The tool never verifies proof contents or grants deployment authority. A reviewer still checks measurements against SPEC-1.0, identifies the exact intended host/data scope and approval, and can reject all declared results.

## Check the referenced files too

Use a private directory containing only independently inspected, sanitized
text witnesses named by their exact SHA-256, with a `.txt` suffix. Keep
it beside the candidate, not inside the archive whose SHA it describes.

```sh
node checks/package/release-evidence.mjs --verify-proof-dir <candidate-sha256> local-evidence.json /absolute/real/private-proof-directory
```

This opt-in review only checks correctly scoped passes on the same build.
It reads a bounded snapshot of each ordinary, single-link, nonempty file
(up to 1 MiB) and compares its exact bytes. Missing, invalid and changed
artifacts keep the release on hold. It never echoes file contents or names.
An invalid or symlinked proof directory exits 2. A verified digest is
not an authenticated signature, independent trial, or validation of a
claim. Even complete packets only reach independent human review and do
not authorize deployment. Keep the directory out of untrusted shared
write access. The old `--verify` form still classifies declarations only.

## Local archive smoke

Run `python3 checks/package/check-unpacked.py <candidate.zip>` with the project Node runtime. It validates the archive, parses the online browser modules and the unified/account scripts before startup, starts from a foreign directory, and checks restart persistence and clean shutdown. Syntax parsing doesn't substitute for a browser playthrough.
