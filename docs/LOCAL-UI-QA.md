# Narrow portrait match and end-to-end UI acceptance

The online boost button could be below the visible area on short portrait touch screens even though the page had no horizontal overflow. In an active match at 320×568, its bottom was y=707.7; at 360×640 it was y=686.4. The compact portrait rule keeps the room actions, clock, board and primary match control reachable; it hides only match-time banner chrome and the disabled account header, not the lobby or its login. The 56 CSS-px hit target is unchanged. Current Chromium y-coordinates after the change: 464.0 at 320×480, 552.0 at 320×568, 560.2 at 360×640, 806.8 at 390×844 (unchanged for that taller layout). No horizontal overflow in those viewport checks. World size, physics, rates and rewards did not change.

Run the dedicated fixture with:
```sh
STRICT=1 CHROMIUM=/absolute/path/to/chromium python checks/local-ui-preview/check-short-portrait.py
```

The independent full signed native PostgreSQL game flow passed in Chromium with 320×568 and 390×844 touch emulation, each paired with a 1280 desktop. Each pair completed an ordinary game and one rematch in the same room, showed the same rendered finals, opened the correct account history, cancelled a purchase without a mutation, then bought and equipped Mint once per account. A fresh sandbox round drew the equipped skin on canvas and paid nothing extra. No unexpected browser errors or horizontal overflow. The local database independently counted two timed receipts and exactly four +10 payouts per viewport pair.

Classic stayed unchanged. All five modes times three arenas opened/played/paused/resumed/reopened at 390 touch emulation plus supplemental 320 touch and 1280 keyboard. Pausing stopped rendered minimap activity, resuming restored it, and returning to the lobby unloaded the Classic iframe and restored focus. These Chromium runs are neither hardware iPhone/Android tests nor claims about 120 Hz/Safari/Windows.

Independent input/focus proof in real Chromium: keyboard navigates the desktop menu, closes the profile with Escape and refocuses the opener. Actual window minimize caused a trusted blur and released Space boost even with no keyup. Emulated phone with the left control accepted two-finger aim+boost, pointer cancellation and real focus travel; clients kept the same seats/final and the online peer's clock/snapshots continued while focus moved. No hidden-tab Safari/hardware claim.

The on-screen FPS value is requestAnimationFrame cadence, not server snapshot frequency. A headless 60 FPS observation does not measure a high-refresh iPhone. For physical acceptance record device, OS, browser, display refresh settings, landscape/portrait, stable in-match FPS with boost, background/foreground or lock, frame drops, and visibility of the boost control. Use an authorized stage with disposable accounts; the local-loopback lab is not opened to the public for this.

## Short desktop windows and tablet widths

A desktop 683×384 CSS viewport had its boost control below the fold (bottom y=794). The same compact landscape arrangement used for touch now applies to short fine-pointer desktop windows at 640 CSS px or wider; it moves match controls beside the playfield. Actual Chromium sanity cases: 768×1024 / 768×480 touch emulation and 1366×768 / 1366×480 / 683×384 desktop. Boost stays in view, at least 44 CSS px on each axis, and its bottom is y=231 in the 683×384 case. Mouse press/release, profile close/focus return and absence of horizontal overflow were verified. This is a half-size CSS viewport rehearsal, not proof of actual browser 200% zoom or physical devices.

## Current FPS/sample and storage resilience

The FPS badge now clears when starting/leaving a room, on visibility transitions and after a discontinuity in render timestamps. Until a new valid sample it shows a placeholder, rather than an old 60/120 number. The component counts elapsed animation intervals without changing the engine or 25 Hz snapshot timing. The 60/120 synthetic clocks passed; actual local headless Chromium measured 60 and cleared the old display on a fresh room. Earlier cached motion modules still allow play without a meter. A long render suspension is not reported as physical refresh.

If a browser refuses to read or save audio/effects/handedness settings, the settings sheet now explains that changes may be lost on reload. Controls still work in-memory, malformed-but-accessible data is treated as normal defaults (not a false warning), and a later successful save clears the relevant write warning. A real Chromium fixture verified normal, malformed, read-denied and write-denied cases, no unsolicited admission or errors.

The same current build also passed active rotation at 390×844↔844×390 and 320×568↔568×320: original seat, server-visible touch/boost with post-rotation aim matching the actually painted board, no automatic new admission/resume, a continuously advancing peer timer and matching visible final. These are emulated orientations, not physical iOS/Android, and there is no promise that an operating system fires a trusted cancellation on rotation.

## Reward under review (owned native PostgreSQL only)

When the optional explicit-block database schema and owned diagnostic capability are enabled, a participant can see «Награда на проверке, монеты пока не начислены» in the account screen. An ordinary automatic retry still shows delay separately; explicit review takes precedence and never promises automatic resubmission. This boolean is projected only against that account's durable unsettled final and corresponding canonical receipt/award. The property is absent otherwise; no match ID, internal review reason or other player's status is added to the profile projection. The stock and non-opt-in profile remain compatible. The public closed stand does not use this PostgreSQL feature.

### Real-time Quick waiting offer

On the exact local game, real Chromium 390 and 1280 CSS px waited the full 20 seconds with no automatic transfer. The button then atomically cancelled a solo Night queue before opening a separate training room with two labelled bots. A delayed Ice exit racing a real admitted opponent got a server rejection and kept both actual players in the original Quick match. They saw the same result and earned no coins. The scenario ran on disposable native PostgreSQL/HTTPS; it used no physical mobile device, hosted endpoint or network impairment simulation.

### Ordinary result when the player joined as a guest

The ordinary timed admission/resume response can now carry a privately scoped boolean guest hint for that exact seat. This does not claim that a signed seat was awarded coins, does not go into shared snapshots, and is absent on older server or unrelated mode paths. A guest final explains in plain Russian why it pays nothing, even after the player signs in before that same round or reloads it. The general profile remains available; only the reward shortcut for that guest result is omitted. The server continues to freeze reward eligibility independently. Tested with one eligible signed opponent and a newly registered former guest in identical timed finals.

### Quick timer across short reconnect

The visible waiting counter keeps the elapsed time for the same solo seat after the first freshly confirmed snapshot. It pauses while disconnected, offline, or hidden, and clears if the seat/room changes or an actually paired/nonwaiting round is observed. Stale timers cannot reveal an offer. The real 20-second threshold still requires explicit action and a server acknowledgment before opening training.

### Arrow keys and WASD together

Client steering now treats arrow/WASD aliases as a single held cardinal direction. A second key pointing right does not skew a diagonal, and pressing left still cancels right even when both right aliases are held. Releasing one alias does not release the direction while its other key remains held. Actual Chromium keyboard events verified five HTTP/SSE input acknowledgements without profile focus/boost changes or new room admissions.

### First paid skin on the release economy profile

The signed release profile's shop clearly points to ordinary timed play solo or with friends, separates Quick/training from eligible matches, and displays the actual per-match and per-UTC-day maximum. The price guidance derives from the current catalog and does not promise a fixed number of rounds. Old and demo responses omit the release-only information. No game rules, prices or eligibility are changed by the guidance.
