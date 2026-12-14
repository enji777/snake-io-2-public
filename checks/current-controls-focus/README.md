# QA-17: current Chromium controls and focus

Run from the candidate's root in a writable local environment with Node 24,
Python Playwright and an actual Chromium executable. The launcher wrapper
may exist even when its executable is missing.

    CHROMIUM=/absolute/path/to/chromium PYTHONDONTWRITEBYTECODE=1 \
      timeout --signal=TERM --kill-after=10s 65s python3 checks/current-controls-focus/run.py

Use `--scope lobby` or `--scope mobile` for an explicitly partial
run when the headless environment cannot produce real window blur. Neither
partial scenario establishes the desktop blur claim; the default still
requires it. The mobile fixture marks the visitor ready via the visible
lobby control before the host starts a timed round.

The isolated fixture uses the candidate's unmodified unified application over
an ephemeral numeric loopback listener with in-memory SQLite. All browser
requests to other origins are blocked. The runner compares served client and
shell bytes to the candidate files and checks source hashes before and after.
The passive observer notes trusted DOM events and clones actual SSE snapshots
for proof; it does not dispatch any event or alter game inputs, timing, or
scoring. Playwright/CDP drives real browser input. The test only uses synthetic
guests, no PostgreSQL or payout.

- Desktop 1280: 23 lobby keyboard stops, visible focus, and Escape from
  profile returning focus to its opener. In an ordinary sandbox, Space
  presses/release, and releasing primary mouse while the auxiliary button
  remains down, are verified against actual accepted HTTP inputs and
  authoritative SSE acknowledgment. Minimizing the Chromium window produces
  a trusted blur with no keyup and actually releases the held Space; keyboard
  controls work again after restoring the window.
- Mobile emulation: no horizontal menu overflow in 390-px portrait and
  844-by-390 landscape viewports. In the portrait ordinary timed match,
  switching to left-handed mode puts the at-least-56-px boost affordance on
  the left. With a held boost contact, a second trusted contact steers and
  the server confirms the changed angle with boost still on. Trusted
  pointercancel releases boost. Trusted Shift+Tab to the HUD also releases
  boost before touchend, and returning focus restores positive touch input.
- The separate desktop peer's authoritative tick and remaining match
  time advance while mobile focus is on the HUD. The two unchanged seats
  observe the same visible final without any automatic resume or rejoin.

Window minimization in the verified headless environment does not mark
the document hidden; trusted window blur is **not** a hidden-tab,
physical-device, OS app-switch or Safari check. Landscape coverage here is
menu layout, not a held-touch rotation test during gameplay. Timed rounds are
shortened for the fixture. The app clock/cadence is unchanged and no response
time, full device matrix, full QA-17 or release acceptance is claimed.

## Keyboard direction aliases

`python checks/current-controls-focus/keyboard-aliases.py` opens the actual localhost game in Chromium and sends trusted arrows and WASD combinations at 1366 CSS px. It verifies five server acknowledgements, including an exact diagonal and cancellation by opposite directions. Holding or releasing a duplicate key for a direction still held by its alias produces no extra steering request. It does not change match physics, exercise physical phone controls, or contact the closed stand.

## Lobby mode rules and application version (DEV-11)

    CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/lobby-rules.py

Real loopback Chromium checks the opened rules at 320, 390 and 1366 CSS px
in the unified game, 320 in the guest-only standalone game and 390 in the
temporary-account profile. Help opens by a trusted tap or keyboard Enter,
does not start a match and does not overflow. The displayed version comes
from the package; the label is not a unique deployment or release SHA.
The rules distinguish local Classic and online rewards, and the standalone
guest build does not advertise an account that it cannot create. Signed
hosted pages, actual Safari devices and physical refresh rates are not tested.
An explicit lesson tap still admits one training room.

## Delayed responses from a previous room

`python checks/current-controls-focus/stale-room-actions.py` opens real
disposable Chromium/HTTP rooms and holds selected **successful real server
responses** in the owned test browser only. The original source reproduced
both faults: a late sandbox revive released the new room's held boost,
and a pending old start disabled the new room's start button. The repaired
client keeps the new boost and sends no unwanted input, accepts a distinct
new start before the old response arrives, and does not unlock the new
pending control when the old response is released. The expected old room
SSE close is marked by its exact path; unexpected observer or page errors
still fail the run. No other routes, protocol, input events, server timing,
or authority state are substituted.

## Closing during room admission

Run `python checks/current-controls-focus/join-cancel.py` with `CHROMIUM`.
A disposable actual room server delays only the first account lookup.
Chromium closes the tab while that request is pending, the fixture observes
the real socket close, and a fresh user action can use the one available room.
HTTP tests also cover the remaining invite seat and two Quick arrivals.
The fix only applies when the server already sees the response closed before
allocating. A lost response after successful admission can still be
ambiguous; neither the product nor this check starts an automatic retry.

## Full room scoreboard

`python checks/current-controls-focus/full-scoreboard.py` opens a real
touch Chromium page at 320 CSS px, after seven legitimate seats are admitted
in the same local game. It proves the eighth player's own row is first and
fits inside the clipped scoreboard, four other leaders remain listed, and the
row survives a viewport rotation without horizontal overflow. The local unit
test separately verifies live rank when scores tie and when the player is
outside the top five. The real browser scenario uses a waiting state; it
does not measure device refresh or change final ranking.

## Last ten seconds of an ordinary round

`python checks/current-controls-focus/final-ten.py` opens real disposable
Chromium with sound muted and reduced effects. The normal server timer
crosses the threshold while the browser steers. The text appears instead
of relying on a color change, the timer is not a continuous live region,
and the shared status has one threshold cue followed by one actual final
cue. No server timer, game logic or audio clocks are replaced. This checks
DOM accessibility signals, not actual screen-reader speech or Safari.

### Slow or unconfirmed lobby entry

Run `CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/lobby-admission.py`.
This uses real browser deadlines at mobile 390 CSS px and desktop 1280 CSS px.
A fixture intercepts only the owned loopback room request. It checks the
slow notice, the 12-second cutoff, restoration of manual controls, no
client replay, one manually chosen training start, a real room-not-found
reply, rejection of a malformed success, and a real late-but-valid Quick
admission. This does not model a remote proxy retaining a committed seat
or prove rollback after a reply is lost.

### Invite copy and manual fallback

`CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/invite-copy.py`
reads the native clipboard on the 1280 CSS px Chromium client and joins
the same ordinary room from the resulting URL in another client at 390
CSS px. A page-local pending clipboard operation on the mobile client
checks selectable fallback, focus restoration, late-completion isolation
and the unchanged connection status. This is not a physical iOS system
clipboard test.

### Room roster and host handoff

`CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/waiting-roster.py`
uses three actual Chromium clients at 1280, 320 and 390 CSS px. It checks
a current roster on each client, hide/reconnect using the browser's
offline setting, explicit host handoff, matching finals, the training
human count and unchanged Quick waiting. The existing `full-scoreboard.py`
also checks all eight human seats in the waiting roster at 320 CSS px.

### Confirm an unacknowledged Quick admission

Run `CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/quick-admission-confirm.py`.
The actual loopback server commits one Quick seat; the browser receives
neither its response nor its cookie. An explicit check returns that same
seat, the second client joins it, and both see the same Quick final.
When the admission never reached the server, the explicit check returns
no seat and issues no new admission. This is a controlled reply loss,
not a real network loss profile.

### Cold lobby startup and resource budget

`CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/cold-lobby.py`
performs thirty cold navigations at each of 390 and 1280 CSS px,
alternating order. It uses a fresh context and disabled cache/service
workers per sample, limits navigation to the local game and applies
browser-side CDP latency/download/upload parameters (50 ms, 10/5 Mbit/s).
A separate local 256 KiB probe verifies that the emulator is affecting
transfers; it is not part of any application sample.

Readiness is the first animation callback with the visible lobby and
installed/effective training and Quick click handlers. Resource Timing
reports the navigation and resulting resources in each cold sample.
Browser-reported transfer and encoded/decoded body bytes are separate;
there is no estimate of TCP/TLS overhead or claim that a CDN compressed the
responses. No audio media, classic game, profile page or lesson module may
be fetched before the measured lobby is ready. A final separate browser
action checks training opens at each width. This is not a physical mobile
benchmark, a hosted cold start, or a packet-level impairment test.

### Confirmed pickup feedback

`CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/pickup-points.py`
triggers a real game pickup at 390 CSS px and repeats with operating-system
reduced motion at 1280 CSS px. The isolated fixture inserts one ordinary
pellet into the local simulation; it never sets the score or invents a client
snapshot. The test observes the canvas write inside the visible arena and a
nonzero authoritative score, then an ordinary result. The quieter case
keeps the normal scoreboard but never draws the floating point label.
Set `SNAKE_PICKUP_BROWSER=webkit` with a supported Playwright WebKit
installation for the same check in the WebKit Linux engine.

### Spectator camera on narrow screens

`CHROMIUM=/absolute/path/to/chromium python checks/current-controls-focus/spectator-camera.py`
seats two real browsers in a timed loopback room. A hash-pinned isolated
fixture positions the two synthetic snakes near opposite sides; an
ordinary server wall collision eliminates the mobile seat. The small
banner and rendered world transform then follow the distant survivor,
without sending movement or offering a respawn. The two rendered results
still agree. Set `SNAKE_SPECTATOR_BROWSER=webkit` to repeat in locally
installed Playwright WebKit rather than Chromium.

## Switch steering between a mouse and keyboard

`python checks/current-controls-focus/steering-source.py` opens disposable
sandbox rooms in actual Chromium and WebKit. It verifies two held arrows,
an actual mouse turn, the release of one old arrow without a steering
request, and a fresh arrow that legitimately takes control back. Five
accepted inputs per browser are observed in authoritative SSE updates.
The preceding client reproduces the unexpected extra turn. This test
does not measure refresh rate or contact the closed stand.

## Edge hint in ordinary bot training

`python checks/current-controls-focus/training-edge.py` opens real Chromium
and WebKit against a disposable loopback fixture. The fixture fixes the
initial approach to the right wall once; the actual physics still advances
the snake, applies collision and sends the authoritative frames. The hint and
its noninteractive 4 px border appear in regular training before elimination,
clear on defeat, and are absent in an ordinary timed match. Special wide-only
bonuses are still absent. No physical device or live host is accessed.

## Confirm exit from an active ordinary match

`python checks/current-controls-focus/leave-confirm.py` opens two real clients
in disposable local rooms, with Chromium at 390 CSS px and WebKit Linux at
768 CSS px. Escape leaves the seat and sends no departure; the other player's
server tick advances while the dialogue is open. An actual confirm sends
one exit and the other player continues. An active bot training room still
exits immediately. Intended stream closures are matched by exact room URL.
No hosting, real accounts, physical device, or final-payout policy is tested.

Short local keyboard-final check (Chromium and WebKit Linux with their
browser runtimes available; 320 CSS px, not a physical phone):

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/keyboard-final.py

Seven synthetic guests hold loopback streams alongside the browser for a
1.6-second round. The browser tabs into the server's full final, uses End
and Home to read all places, and starts the next round by keyboard. No
hosted traffic or payout is involved.

Short shell dismissal check (real local Chromium and WebKit Linux):

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/modal-backdrop.py

The profile keeps an unsent local draft after a drag from its header to the
outside. A complete backdrop click or an Escape from the profile still closes
it. Also checks a backdrop tap with Chromium's mobile touch emulation.

Short account focus check at 320/390 CSS px:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/profile-auth-focus.py

A real local form checks keyboard registration, logout, a rejected password,
and successful login. Account refresh and rejected credentials do not steal
focus. The wallet survives the sequence. Uses only synthetic loopback data.

Short keyboard shop check at 320/390 CSS px:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/profile-shop-focus.py

A synthetic account buys and selects Mint by keyboard, retains card focus
after an ordinary refresh, and resets to the default look. The browser
records one purchase and verifies the unchanged balance after both equips.

Short room goal check:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/round-copy.py

A real local 18-second timed fixture checks that the room does not show
an invented 60-second duration. The training goal and the no-reward result
are also verified, with no change to the round protocol or eligibility.

Short-profile viewport coverage (Chromium/WebKit Linux):

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/profile-short-view.py

Shrinks the viewport to 320×244 CSS px during registration; the form,
purchase cancellation and closing the profile remain usable. This is
layout-viewport simulation, not an actual Android/iOS software keyboard.

Short Canvas body-command benchmark at 390 px and 1280 px:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/trail-viewport.py

Counts actual Canvas commands across 30 animation callbacks. The loopback
fixture projects eight long trails for drawing only: one own, one crossing
the viewport, six fully outside. No physical 120 Hz, network or match-load
claim follows from this scene.

A matching raster check compares the sampled on-screen crossing tail with
and without culling (no food in this test fixture):

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/trail-viewport-raster.py

Short-screen room link regression (Chromium/WebKit Linux):

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/invite-short-match.py

Two players in a local timed match. A fixture clipboard rejection opens the
manual link at 320×480 and 480×320 in either handedness layout. The boost
target stays in place, the clock keeps running for the peer, and closing the
link restores focus. Chromium verifies a fresh touch boost; WebKit uses
keyboard input after the compact touch layout check.

Interface build code:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/ui-build-code.py

Checks Settings with JavaScript disabled on two local origins. The code
survives a reload and differs when only the stylesheet bytes change.

Invitation timing test:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/invite-phase.py

A real local game rejects an invited friend during an active round, keeps
the same link, and admits them only after the final and a new explicit click.

Clock vs connection hint regression:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/offline-clock.py

Uses a real loopback match in both browser engines. An injected browser
offline hint leaves the test stream running to model already arriving frames.
The displayed time stays unavailable until an accepted frame after the
online hint. The peer's authoritative clock continues and the room is unchanged.

Input gate during recovery:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/offline-boost-gate.py

An injected offline signal during a real two-client loopback match releases
held boost. The online hint by itself cannot re-enable it; a fresh accepted
snapshot does. The peer keeps playing in the same room.

Skin selection with an interrupted server reply:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/equip-reply-timeout.py

Uses real Chromium and WebKit against a disposable loopback account.
The browser wrapper withholds successful equip/reset response bodies or
prevents an attempted reset from transmitting. The profile rereads the
equipped skin without repeating a POST, preserves keyboard focus, and
the database audit confirms no extra purchase or change in balance.

Profile availability while the skin catalog stalls:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/catalog-start.py

Both engines use the real loopback profile and a disposable account.
With the first catalog response held, registration, balance and match
history still work. The retry loads the shop without navigation, restores
keyboard focus, and allows one real purchase.

Painted trail comparison:

    QA_ENGINE=chromium QA_OUT=/tmp/snake-trail-png CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/tail-contrast.py

Repeat with `QA_ENGINE=webkit` and an installed browser. The short loopback
fixture places the six skin fills, a default-color control and a shielded
same-color control at fixed world coordinates without food or simulation
measurements. It records actual canvas pixels on Night and Ice at 320,
390 and 1280 CSS px, including reduced-motion at 320. The sampled contrast
is local to this scene, not an accessibility or device certification.

Lobby recovery after a stalled lesson asset:

    QA_ENGINE=chromium CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/lesson-load-timeout.py

Repeat under WebKit with `QA_ENGINE=webkit`. The real lobby must unblock,
even before the optional lesson module is released. The late module may not
join a room by itself; a manual normal training and a fresh healthy guided
lesson are both tested.

Keyboard focus after a refused room entry:

    QA_ENGINE=chromium CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/join-focus-failure.py

Repeat under WebKit with `QA_ENGINE=webkit`. A missing room restores
focus, a pending refusal does not steal focus from the nickname field,
and a confirmed new seat focuses the board. All admissions are explicit.

Compact touch arena with nonzero safe insets:

    CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/mobile-safe-area.py

Actual Chromium evaluates the safe-area CSS environment values set by CDP.
The test crosses portrait/landscape with a second local player and checks
both boost placements, accessible geometry, and accepted touch press and
release. Set `QA_SIGNED=1` to add a real equipped cosmetic, a signed-vs-guest
final, and one verified award. This is browser emulation, not an iPhone or
Android device test.

Short landscape final with simulated safe insets:

    QA_PROFILE=1 CHROMIUM=/absolute/path/to/chromium python3 checks/current-controls-focus/final-safe-touch.py

The genuine eight-seat loopback result stays usable with nonzero insets.
The profile opens from that result and stays inside the usable screen as
it rotates. Making an account does not retroactively grant a guest award.
A manual touch swipe exposes the replay button and one tap starts a new
round on the same seat. This is Chromium emulation, not physical hardware.


## Catalogue changes and weak-feed feedback

Run these commands from an unpacked candidate with Node 24, Python Playwright and
CHROMIUM pointing to a local Chromium executable:

    python3 checks/current-controls-focus/selected-room-closed.py
    python3 checks/current-controls-focus/selected-room-started.py
    python3 checks/current-controls-focus/training-frame-context.py
    python3 checks/current-controls-focus/visible-feed-audio.py

The catalogue checks run at 320 (emulated touch) and 1280 CSS px (keyboard).
They verify focus, the password draft, no unintended admission and the explicit
next-round path. The frame report check changes emulated DPR while the clamped
backing canvas stays the same, then checks a separate stable sample and pause.
The Web Audio check uses two disposable loopback browser seats, holds incoming
delivery and tests both a duplicated and genuinely advancing snapshot. It uses
a hash-pinned fixture for starting positions and never contacts a hosted game.
These checks do not qualify physical phones, speaker output, display refresh
rate, or network-level packet loss.


## Offline buffer, profile and large text

    python3 checks/current-controls-focus/offline-buffered-frame.py
    python3 checks/current-controls-focus/profile-password-visibility.py
    python3 checks/current-controls-focus/profile-shop-stable.py
    python3 checks/current-controls-focus/lobby-large-text.py
    python3 checks/current-controls-focus/match-large-text.py

These use Chromium on an isolated local app. The offline case holds the current
stream, delivers an advancing frame during a synthetic offline hint, then
repeats it after going online. Only a genuinely new frame may resume controls.
The profile tests use ephemeral credentials, verify masking and a single debit,
and check exact shop DOM node retention on identical account reads. To check
the hidden password toggle with an older script, pass the current and prior
unpacked roots to the visibility witness; omit both for its default local run.

The two layout witnesses set and check a 200% root text size using the CSSOM.
This is not native browser zoom, actual mobile OS font scaling, or evidence
about physical iPhone/Android. Native zoom and the real-device checklist
remain separate.

## Overlapping boost keys

`held-boost-keys.py` opens the actual loopback sandbox at 1280 px. Space
and Enter on the focused Boost button remain independent holds in both
release orders. The last release and moving focus to a menu control are
confirmed by server acknowledgment; releasing cleared keys emits no input.

## Room password visibility and invitation draft

`room-password-visibility.py` opens a real password-protected room in an
isolated loopback Chromium run at 320 and 1280 px. A trusted paste of the
same link or reselecting the same card keeps the current draft. The
companion `selected-room-started.py` witness checks that reselection for
the next round keeps the password without silently admitting the player.
Trusted tap or Enter shows and hides
the draft; the password is masked again on page hide and before admission,
and toggles send no writes. Wrong and correct attempts get real responses.

`public-short-lobby.py` also covers touch landscape 568×320 and 844×390
in Chromium and WPE WebKit: both arena themes keep the account warning,
arena switch, Quick and Rooms in the first viewport with 44 px controls.
Tapping Rooms makes a directory read, not a game admission. Tall portrait
retains the artwork. This is local browser geometry, not a physical phone.

`landscape-room-entry.py` opens an actual named public room with one
localhost player, then enters it from the visible directory with a second
player using touch at 568×320 in Chromium and 844×390 in WebKit. A direct
opening scrolls the summary only when the list would start below the fold;
programmatic opening does not move the page. No scroll or code entry is
needed between the trusted tap on Rooms and the tap on the room card.

### Room access confirmation in a short viewport

Run `open-room-visibility-focus.py` with `CHROMIUM` and `QA_WEBKIT` set.
From the real public beta app on loopback, a touch tap on the open-access
shortcut preserves the room title and sends no room admission. The select
keeps focus and is fully visible at 320×250, 568×320 and 844×390 CSS pixels.
The 320×250 case reproduces the offscreen select on the unchanged build.
It approximates a short viewport but does not emulate an OS keyboard.

### Keyboard focus when the first open room appears

Run `fresh-room-replaces-empty-focus.py` with `CHROMIUM` and `QA_WEBKIT` set.
In the real public beta app on loopback, a second browser creates an open
room while the first has focused the empty-list shortcut at 320×250 CSS px.
A regular catalogue refresh moves focus to the visible filters, not offscreen
or to a join button. Pressing Enter opens filters and sends no room admission.

### Static boost marker with reduced effects

Run `quiet-boost-raster.py` with `CHROMIUM`, `QA_WEBKIT` and
`ORIGINAL_VISUAL` (the unchanged baseline `online/public/visual.js`).
It compares actual Canvas pixels for both arenas, four directions and
own/remote heads. The small cue is behind the head only during boost.
Quiet idle and the normal wake stay pixel-identical. This is a render
comparison, not a physical refresh-rate or live match measurement.

### Boost cue clearance around the minimap

Run `boost-map-clearance.py` with `CHROMIUM`, `QA_WEBKIT` and
`ORIGINAL_CLIENT` (the unchanged baseline `online/public/client.js`).
The paired browser raster places the real short marker or ordinary wake
under the default portrait minimap corner. The revised minimap moves to
the safe corner, preserves those pixels, and does not move when idle.
No game input, server state, or actual screen refresh is measured.

### Keyboard focus on boost exhaustion

Run `boost-exhausted-focus.py` with `CHROMIUM` and `QA_WEBKIT` set.
The loopback fixture inserts a single pellet while retaining ordinary
collection, boost spending and server-confirmed input. Holding Enter on
the boost button spends it, disables the boost button and returns focus to
the board. The next ArrowUp still produces a confirmed nonboost turn.

### Public leaderboard range and retry position

Run `leaderboard-period-scope.py` and `leaderboard-retry-viewport.py`
with `CHROMIUM` and `QA_WEBKIT` set. The first loads the real public
beta entry point on loopback and checks the named table's actual range
and arena on selection, URL reload, and browser back at phone widths.
The second introduces a temporary read failure with a full synthetic board
and verifies the rows remain while retry returns focus to a visible filter.
Both are read-only and use no real player data.

### Progress read after a suspended tab

Run `progress-read-park.py` with `CHROMIUM` and `QA_WEBKIT` set.
A disposable public-beta account opens progress. The test holds a prior
progress read during a simulated hidden/visible cycle. On the next return
a fresh read restores the same balance and unsaved name draft without
waiting or sending any write. The late synthetic reply cannot change them.

### Temporary account notice in a tall phone match

Run `tall-phone-arena-notice.py` with `CHROMIUM` and `QA_WEBKIT` set.
The full reset disclosure appears in the real public-beta lobby before
admission and after leaving. The 390×844 room and active round keep a
single-line reminder with the same height. Physical phones are not tested.

### Tall portrait public-beta arena sizing

Run `tall-phone-board-room.py` with `CHROMIUM` and `QA_WEBKIT` set.
The real public beta on loopback starts from the scrolled room editor.
The 390×844 and 430×932 viewports gain 16 CSS px for the board without
pushing the 56px boost target out of view. Narrow/shorter portrait keeps
the old board size, and the 390×844 check starts an actual timed round.
No physical-device or higher-FPS claim.
