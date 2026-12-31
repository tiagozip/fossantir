const assert = require("node:assert/strict");
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    const failed = [];
    page.on("response", response => {
      if (response.status() >= 400) failed.push(response.url());
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.route('**/*', route => new URL(route.request().url()).hostname === 'localhost' ? route.continue() : route.abort());
    for (const path of ['/workspace/carbon', '/workspace/carbon/ri.carbon.main.workspace.home/home']) {
      await page.goto(`http://localhost:5463${path}`);
      await page.waitForTimeout(5000);
      console.log(JSON.stringify({ path, body: await page.locator('body').innerText(), errors, failed }));
      assert.ok((await page.locator("body").innerText()).includes(path.endsWith("/home") ? "Customers" : "Select a workspace"));
    }
    assert.ok(errors.every(error => error.includes('SecurityContext provider') || error === 'Failed to load resource: the server responded with a status of 404 (Not Found)'));
    await page.screenshot({ path: '/tmp/carbon-port.png' });
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
