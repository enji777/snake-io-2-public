# Timed-match start feedback
From a candidate, run `SNAKE_QA_BROWSER=/path/to/chromium python checks/start-response-browser/run.py .`.
Set `SNAKE_QA_ENGINE=webkit` and point to the Playwright WebKit launcher for a second engine.
Both clients use the actual loopback server and accepted game stream. The fixture injects two active-lobby rejections and changes only the ordering/content of the later client HTTP response after the real start. This is not a hosted latency, load, or physical-device check.
