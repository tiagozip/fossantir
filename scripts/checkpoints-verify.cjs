const { chromium } = require('/srv/fossantir/har/shim-swarm/tools/node_modules/playwright');
const { capToken } = require('./cap-token.cjs');

const origin = 'http://127.0.0.1:6230';
const username = process.env.FOSSANTIR_ADMIN_USERNAME || 'admin';
const password = process.env.FOSSANTIR_ADMIN_PASSWORD;

if (!password) throw new Error('FOSSANTIR_ADMIN_PASSWORD is required');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('requestfailed', (request) => {
    failedRequests.push(`${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`);
  });

  const loginResponse = await page.request.post(`${origin}/login/password`, {
    data: { capToken: await capToken(origin), username, password },
    headers: { origin },
  });
  if (!loginResponse.ok()) {
    const body = await loginResponse.text();
    throw new Error(`login failed ${loginResponse.status()} ${body}`);
  }
  const cookies = await page.context().cookies();
  await page.context().addCookies(cookies);

  const appResponse = await page.goto(`${origin}/workspace/checkpoints-app`, { waitUntil: 'networkidle' });
  if (!appResponse || !appResponse.ok()) throw new Error(`checkpoints app failed ${appResponse?.status()}`);
  await page.waitForTimeout(2000);

  console.log(JSON.stringify({
    url: page.url(),
    title: await page.title(),
    pageErrors,
    consoleErrors,
    failedRequests,
    bodyText: await page.locator('body').innerText(),
  }, null, 2));

  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
