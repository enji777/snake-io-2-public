# Room directory refresh

Use a Playwright-enabled Python environment and Node 24. From the project root:

    SNAKE_QA_BROWSER=/path/to/chromium python checks/room-refresh-browser/run.py .

Set `SNAKE_QA_ENGINE=webkit` and provide an installed Playwright WebKit launcher to repeat the run. The server binds to loopback, uses an in-memory SQLite account store and never contacts the hosted stand. Synthetic room-list responses exercise focus retention, stale admission and filters, conflicting codes and a subsequent clean refresh at 390 and 1280 CSS px.
