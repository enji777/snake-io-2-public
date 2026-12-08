# QA‑02: current Quick pairing, same-session rematch and explicit cancellation

```sh
npm ci --prefix accounts/postgres-lab
CHROMIUM=/absolute/path/to/chromium python checks/current-quick-flow/run.py
```

Actual Chromium at 390 touch emulation with 1280 desktop, the unchanged game's signed local HTTPS, and one new disposable native PostgreSQL child. The browser only requests the local fixture. No app, hosted service, or real user data is changed.

The guest first opens a genuine separate sandbox, whose invite is loaded by the signed player. It stays ready without entering; the game hides Quick until the invitation is explicitly cleared, then clears both field and URL. No packet for joining/resuming that actual parent room is sent by the invited player. Two Night Quick results are reached by both actors, first as signed+guest, then from each client's real "Найти новый матч" action. The prior same-seat leave has a real HTTP 200 / ok acknowledgement **before** each client's new /room request; the new pair gets a distinct room and two fresh human seats. Both clients see the same visible and canonical finals. Desktop Space produces a real authoritative input acknowledgement.

Ice then exercises a deliberate waiting cancel followed by a distinct wait/search room, two fresh humans, and the same result on both clients. The former guest creates an account only after the Night results; its history is empty. A third Quick with both signed still pays nothing. PostgreSQL verifies both wallets at the original 100 registration balance, only two starter entries, and zero receipts, lifecycle records, outcomes, match ledger or other account events. No resume, manual start or accidental training request occurred. The harness covers an acknowledged cancellation, not packet-loss cancellation, a 20-second training-offer boundary, public hosting, real mobile or release acceptance.

## Whole 20-second Quick offer and atomic pairing race

Run `python checks/current-quick-flow/training-offer.py` with the same fixture prerequisites. Three real Chromium pages, using the exact candidate and disposable signed HTTPS/PG app, wait the real 20 seconds (no substituted clock) in two arenas. They confirm no forced admission before/after the guidance appears; in Night, the explicit switch receives the real waiting-cancel acknowledgement before opening a distinct practice room, then a human starts a round with two bots. In Ice, the fixture holds only the owned browser's exit request while a second human is admitted, then forwards it to the real server. The server rejects the stale transition; both humans keep their original Quick seats and see the same final. No further admission or balance/settlement events occurred. This is a controlled browser scheduling situation, not evidence about internet packet loss.

## Ordinary timed guest snapshot and late sign-in

`python checks/current-quick-flow/timed-guest-entry.py` opens real Chromium contexts at 1280 and 390 CSS pixels under the disposable native PG/TLS gate. A guest makes an account after seat admission and reloads. Resume preserves that seat and its own guest hint; shared results and other clients never carry that hint. The final clearly states no guest reward and does not show the match-reward shortcut, while the general profile remains available. The previously signed opponent receives one ordinary reward and both clients see identical final ranking. No browser storage adds eligibility or account details, and no hosted service is used.

## Short offline interval without losing waiting time

Run `python checks/current-quick-flow/waiting-reconnect.py`. A 390 CSS-px real Chromium context waits about 13 active seconds, uses the browser's real offline/online toggle for 3.6 seconds, and gets a new authenticated snapshot for its already owned Quick seat. Already observed waiting time is kept, the disconnected period is excluded, no second room is admitted, and the optional training offer takes only the remaining visible waiting time. The normal separate training/race witness still applies. This is browser offline behavior on a synthetic localhost fixture, not a packet-level reference network qualification or physical phone.

## Guest result: sign in for future matches

`python checks/current-quick-flow/guest-next-profile.py` opens a real 320
CSS-pixel touch Chromium page on disposable signed localhost TLS/PG. After
an ordinary guest final it opens the general account panel, not reward history.
Closing returns focus; registering from that panel hides the invitation and
returns focus to the visible profile control. The original guest result and
seat stay unchanged, with zero account history. A new signed ordinary room
then settles exactly one 10-coin reward. The database audit counts only the
new signed receipt and payout. The separate Quick and late-login witnesses
verify that neither Quick nor an already signed player sees the invitation.

## Voluntary host handoff in ordinary timed rooms

`python checks/current-quick-flow/timed-host-handoff.py` opens three
actual Chromium contexts against disposable signed localhost TLS/PostgreSQL.
The guest host leaves a waiting room; the earliest of its two remaining
signed seats can immediately start without anyone rejoining. Both see
the same two-player final and get one reward each. That new host then leaves
after the final and the remaining signed player starts again in the very
same room. The audit requires two receipts and just three payouts.
The separate server tests hold real route execution at preparation,
active play and final settlement to confirm that explicit exit neither
drops an accepted participant/result nor starts a cancelled preparation. After an active voluntary exit, the peer can start the next round once the first final exists.
