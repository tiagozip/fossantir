const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    const failed = [];
    page.on("response", (response) => {
      if (response.status() >= 400) failed.push(response.url());
    });
    await page.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "localhost") return route.continue();
      return route.abort();
    });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto("http://localhost:5455/workspace/logic-app");
    await page.waitForTimeout(8000);
    console.log(JSON.stringify({ body: await page.locator("body").innerText(), errors, failed }));
    await page.screenshot({ path: "/tmp/logic-port-home.png" });
    assert.ok((await page.locator("body").innerText()).includes("AIP Logic"));
    assert.ok(!(await page.locator("body").innerText()).includes("Failed to initialize"));
    await page.getByText("All", { exact: true }).click();
    await page.getByText("Saved contract check", { exact: true }).click();
    await page.waitForTimeout(5000);
    console.log(JSON.stringify({ url: page.url(), body: await page.locator("body").innerText(), errors, failed }));
    await page.screenshot({ path: "/tmp/logic-port-editor.png" });
    assert.ok(page.url().includes("/logic-app/ri."));
    assert.ok(errors.every((error) => error === "Failed to load resource: the server responded with a status of 404 (Not Found)" || (error.includes("comments/ws/subscriptions") && error.includes("Unexpected response code: 200"))));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
