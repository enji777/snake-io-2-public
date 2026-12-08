# FPS display continuity

From the exact candidate, set CHROMIUM to the local executable and PRIOR_MOTION to the previous verified Desktop Reflow candidate's motion.js. The harness pins its checksum and exchanges that one asset only in the second disposable Chrome page. There is no staged/prod request.

Run `python checks/frame-meter-browser/run.py` with those two settings. In the first page headless Chromium publishes its own measured animation rate, then leaving and opening another room clear the old number. In the second page the prior cached module has no new meter; the old graph still plays without browser errors or a misleading FPS value. Numeric 60/120 Hz intervals and discontinuities are a separate deterministic unit test; neither is a physical display measurement.

## Short matched comparison of two exact builds

Run `compare-builds.py` with `CHROMIUM`, `PRIOR_ROOT`, `CANDIDATE_ROOT`,
`PRIOR_MANIFEST_SHA`, and `CANDIDATE_MANIFEST_SHA`. The two roots must
already be independently identified, verified Snake source archives.
The portable test verifies each pinned manifest and every listed member
before launching the product. It never uses the working copy's stale
manifest or connects to an external server. Do not supply a live URL.

Two short ordinary one-guest trials per build and per arena alternate
execution order in the same Chromium 1366×768 desktop session, but use
fresh BrowserContexts and separate disposable loopback HTTP processes.
Only a hash-checked test loader fixes the round seed in memory; no runtime
file is edited. Sim speed, clocks, protocol and account eligibility remain
unchanged. Browser controls are trusted key presses. A passive observer
measures requestAnimationFrame intervals, received snapshot gaps and
control-fetch-start to the exact acknowledged SSE receive on that page.
Its clone/parse has overhead, equally present for both builds. Acknowledgment
is neither network RTT nor input-to-photon. The artifact includes raw values,
per-trial p95, and sample counts instead of a single overall FPS delta.

This is a low-load comparison on an unreserved execution host. Do not infer
a physical refresh rate, Android/iPhone behavior, public Internet, a protocol
SLA, or reference-host throughput from it. Compare numerical differences to
within-build variability and preserve failure logs separately. The formal
device/long-load/host gates are unchanged.
