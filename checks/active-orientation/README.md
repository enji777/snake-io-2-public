# QA-17: rotate during an active ordinary match

```sh
CHROMIUM=/absolute/path/to/chromium python checks/active-orientation/run.py
```

Actual Chromium touchscreen emulation, using the existing QA-17 local unified fixture and disposable guest sessions. At 390×844 → 844×390 → 390×844 and 320×568 → 568×320 → 320×568, both orientation changes occur during a held boost gesture in one active ordinary match. The Chromium orientation event is trusted. The test checks that the original contact releases boost on lift (or on a trusted cancellation if the browser supplies one), then a real new touch reaches the moved boost control and takes effect. Each input must appear in both HTTP and authoritative SSE acknowledgements.

A passive canvas observer records the actual own-head drawing transform without changing app inputs or timing. After each rotation a genuine touch targets the new board geometry, and the server-accepted direction must agree with the expected world angle of the real touch and most recent render. The clock, invite, exit, boost and board remain reachable in-screen; the board still references the gesture description (compact landscape visually clips the helper but does not remove its DOM reference). The game board and HUD do not overlap at the tested targets. The short portrait boost's edge can round to within one CSS px of the viewport bottom; its center and 56 px control remained usable.

The separate desktop peer's authoritative timer advances without a reload. Both real clients stay on their original seats and see the same game result, with no unsolicited join/resume. Source hashes are printed. No application edits, data writes outside the ephemeral game fixture, physical iPhone/Safari, whole QA-17 or live platform claim.

Optional smallest portrait/landscape coverage (both handedness layouts):

    CHROMIUM=/absolute/path/to/chromium QA_SHORT_PORTRAIT=1 python3 checks/active-orientation/run.py

Rotates 320×480 → 480×320 → 320×480 in two separate short local rounds.
Checks that the boost remains a full 56 px target inside the viewport.

## Short displays with simulated system insets

When the browser has no usable OS-inset emulation, these local fixtures
replace only safe-area CSS inputs and may show a test connection warning.
The match, rendering engine and controls are real browser components,
but the physical screen and its operating system are not being tested.

    CHROMIUM=/absolute/path/to/chromium QA_INSET_SHAPE=short QA_ROOM_LABEL=1 QA_LINK_CUE=1 python3 checks/active-orientation/run-simulated-insets.py
    WEBKIT=/absolute/path/to/webkit python3 checks/active-orientation/run-simulated-insets-webkit.py

The Chromium test holds real emulated touch across rotation. The WebKit
test checks direction with a trusted tap and separately holds the boost
with the keyboard. Both use local disposable rooms, exercise both boost
positions and check safe-area bounds and the same final for both seats.
