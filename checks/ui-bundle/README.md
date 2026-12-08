# QA-24: pinned stock game UI laboratory

The actual unified and standalone game factories accept an explicit
`localPinnedUi: true` only for an ordinary owned loopback fixture. The
normal launcher, existing gated/Render/relay, wide training experiments and
compact native configurations do not select it. No authentication, room,
profile, Classic or API content enters the versioned static asset map.

In this local mode, a game page pins stock JS and CSS to an exact generation.
Relative imports stay in the same graph. Unknown generations never map to
current bytes. If an entry or a nested dependency is missing, controls stay
inert and the page offers its ordinary user-activated reload link. Styles and
the shell are loaded before the room client is started. No inline script,
CSP changes, automatic join or live host actions are required.

Run with `CHROMIUM` pointing to the Chromium executable and the installed
Playwright browser dependencies available:

```sh
python3 checks/ui-bundle/stock-smoke.py
```

This tests real local sockets and actual Chromium/WebKit, not the physical
devices or a provider deployment. It tests a rollback between two versions
that know versioned URLs. A previously shipped unversioned page predates
this guarantee; old ordinary URLs are intentionally left alone here.

`launcher-profile-classic.py` compares the ordinary and opt-in
`SNAKE_LOCAL_PINNED_UI=1 node launcher.mjs` modes in the same disposable
installation and browser origin. It checks an actual profile purchase,
reopened wallet and equipped skin, Classic setting, pause/unload and
entry back to an online room. The local launcher is the only CLI that
reads this variable; server and hosted launchers are unchanged.

`active-resume.py` stops a dependency during one browser's reload in a
short signed-vs-guest ordinary match. The incomplete UI stays inert and
explains that online play is not paused. The peer continues. An explicit
second load returns to the same seat; the match ends on both clients with
the same final, and the account receives just one +10 across two reloads.
The guest has no wallet. Only disposable local accounts are used.

The generation digest binds *rendered* markup as well as assets, with
only its self-referential generation base replaced by a fixed placeholder.
The switch test edits one generated notice (not the raw template, JS
or CSS) and requires a distinct generation before testing both directions.
