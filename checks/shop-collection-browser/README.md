# Collection and purchase flow

From the checkout, with Node 24 and Python Playwright:

    SNAKE_QA_BROWSER=/path/to/chromium python checks/shop-collection-browser/run.py .

For Playwright WebKit set `SNAKE_QA_ENGINE=webkit` and use its launcher. The game binds to loopback with temporary, synthetic accounts only. The test visits the actual profile iframe at 320, 390 and 1280 CSS px: filter views, one confirmed purchase, a change to the gap on an unaffordable card, a read-only purchase shortcut, separate explicit equip, and account switching. It does not use a hosted account, change the closed stand, or stand in for testing real phones.
