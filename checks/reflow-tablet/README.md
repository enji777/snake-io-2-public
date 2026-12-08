# Compact desktop and tablet layout, local Chromium

Run `CHROMIUM=/absolute/path/to/chromium python checks/reflow-tablet/run.py` from the candidate. Uses disposable in-memory SQLite and consumes no external sites. Tablet touch emulation is separate from desktop emulation. The 683×384 case is constrained half-size CSS layout, not a measurement of actual 200% browser zoom, and not a physical device.

The harness opens and closes the profile, verifies focus returns to its trigger, starts a local training round with the real app and checks that the boost target is fully visible without horizontal scrolling. Desktop cases additionally press and release the moved button with real Chromium mouse events. Board bounds, boost rectangle and viewport limits are read from the DOM.

## Short desktop purchase and result, with a separate native zoom gate

From the candidate:

    CHROMIUM=/absolute/path/to/working/headless-shell \
      python checks/reflow-tablet/native-zoom.py --layout-only

    CHROMIUM_FULL=/absolute/path/to/full-chromium \
      python checks/reflow-tablet/native-zoom.py

The fallback is a real 683×406 CSS-pixel layout, **not browser zoom**. It
registers a disposable account, opens rules via Enter, buys/equips Mint
after cancelling once, starts and finishes an ordinary room, and opens its
reward history. It verifies no horizontal overflow in the game and profile,
dialog bounds, focus return, exactly one purchase/equip and one reward.

The separate native path requires a full Chromium build supporting unpacked
extensions in headless mode. It uses a fresh throwaway profile and an
extension restricted to the exact fixture tab on loopback. Before running
the same product flow it calls native [`tabs.setZoom`](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-setZoom)
at 1 and 2, reads the factor back, requires the physical window width to
stay fixed, DPR to double, both layout dimensions to halve within 2 CSS px,
and pinch/visual-viewport scale to remain one. No CSS `zoom` or CDP pinch
emulation is accepted as evidence. See [Playwright's persistent extension
setup](https://playwright.dev/python/docs/chrome-extensions).

The fallback passed in Chromium 153.0.8010.0. The independent native path
has **not passed**: the available cloud denied the browser's process-singleton
socket before Chromium 156 could start, including the authorized broader
tool run. Re-run on an appropriate isolated desktop/runner and record the
actual measurement rather than substituting the fallback. No user browser
profile, production service or physical device was accessed.
