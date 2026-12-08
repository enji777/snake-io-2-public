# Render work during a controlled packet burst

Use a Playwright-enabled Python environment and Node 24. Pass the known prior local checkpoint with food coalescing but without the scoreboard optimization, and then the candidate:

    SNAKE_QA_BROWSER=/path/to/chromium python checks/paint-burst-browser/run.py /path/to/food-coalesce-baseline .

Set `SNAKE_QA_ENGINE=webkit` with an installed Playwright WebKit launcher to repeat. The loopback fixture captures eight actual local match events, marks their food/scoring fields for the browser witness and delivers them together. It instruments only the test context, and expects exactly one food-layer draw and the same final visible score in both builds, with the scoreboard sorts falling from eight to two. This counts operations, not player FPS, performance on devices, or Internet latency.
