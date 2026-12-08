# Timed Quick leave confirmation

Run Node 24, Python Playwright, and a compatible browser from the checkout:

    SNAKE_QA_BROWSER=/path/to/chromium python checks/round-exit-browser/run.py .

For WebKit set `SNAKE_QA_ENGINE=webkit` and supply its launcher. The fixture starts the actual game on loopback with two disposable guests (390 CSS px and desktop). It covers immediate cancellation of waiting search, the prompt from countdown through active play, no leave request on Stay or Escape, accepted keyboard control from the restored arena focus, and one confirmed leave. No accounts, sustained load, or live hosted requests are used.
