# QA-16: current signed HTTPS/PostgreSQL game flow

```sh
npm ci --prefix accounts/postgres-lab
CHROMIUM=/absolute/path/to/chromium python checks/current-mobile-flow/run.py
# Or --width 320 / --width 390 for the narrow browser paired with desktop.
# --engine webkit uses the installed Playwright WebKit runtime.
```

By default this runs actual Chromium at 320×568 and 390×844 CSS px with touch emulation and a 1280 px desktop peer. Each pair uses a distinct throwaway native PostgreSQL child and the normal signed, loopback HTTPS game gate. No production service, external account, or database is used. Node 24, OpenSSL, and Python Playwright are required.

Both participants register through the embedded profile, enter the same timed room, see the same server and rendered results, then rematch in their original room. Profile is disabled during play. The final “Награда и история” action moves focus to the match history; closing returns focus to that action. A Mint purchase cancellation leaves wallet and request count unchanged; after confirmation there is one buy and one equip per participant. Both join a distinct free arena, where Mint is visible in the actual game state and drawn onto the client canvas. The exact wallet sequence is 100 → 110 → 120 → 60 with no new sandbox earnings.

The harness verifies no horizontal overflow in lobby, arena, or embedded profile, an on-screen purchase confirmation, the expected focus transitions, no extra top-level navigation, exact mutation counts, and no unexpected console errors. The pre-login 401 from the usual current-account status probe is classified separately. PostgreSQL independently confirms both match receipts, four +10 payouts, two -60 purchases, and matching inventory/selection. Touch and widths are emulated. Linux WebKit evidence is not native Safari on iPhone or macOS; actual Windows hardware is not covered either.
