const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    await page.route("**/*", (route) => new URL(route.request().url()).hostname === "localhost" ? route.continue() : route.abort());
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto("http://localhost:5464/workspace/narrative");
    await page.waitForTimeout(6000);
    console.log(JSON.stringify({ body: await page.locator("body").innerText(), errors }));
    await page.screenshot({ path: "/tmp/narrative-home.png" });
    assert.ok((await page.locator("body").innerText()).includes("Welcome"));
    const data = await page.evaluate(async () => {
      const response = await fetch("/graphql-gateway/api/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: 'mutation { favoriteV2(rid: "ri.workspace..application.control-panel-app") { ... on WorkspaceApplication { id rid favorited } } }' }),
      });
      return response.text();
    });
    console.log(data);
    await page.reload();
    await page.waitForTimeout(4000);
    console.log(JSON.stringify({ reloaded: await page.locator("body").innerText(), errors }));
    if (process.env.VERIFY_PORT) {
      assert.ok(data.includes('"id":"control-panel-app"'));
      assert.ok((await page.locator("body").innerText()).includes("Control Panel"));
      await page.getByRole("button", { name: "Sign Up", exact: true }).click();
      await page.waitForTimeout(1500);
      await page.reload();
      await page.waitForTimeout(4000);
      assert.equal(await page.getByRole("button", { name: "Sign Up", exact: true }).count(), 0);
      assert.deepEqual(errors, []);
      console.log("newsletter signup survives reload; no console or page errors");
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
