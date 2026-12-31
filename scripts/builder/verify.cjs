const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    await page.route("**/*", (route) => new URL(route.request().url()).hostname === "localhost" ? route.continue() : route.abort());
    page.on("pageerror", (error) => errors.push(error.stack));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.context().request.get("http://localhost:5622/multipass/api/me");
    await page.goto("http://localhost:5622/workspace/builder");
    await page.waitForTimeout(5000);
    await page.getByRole("button", { name: "New pipeline", exact: true }).first().click();
    await page.waitForTimeout(5000);
    const body = await page.locator("body").innerText();
    console.log(JSON.stringify({ body, errors }));
    if (process.env.VERIFY_PORT) {
      assert.ok(body.includes("Create new pipeline"));
      assert.deepEqual(errors, []);
      const response = await page.context().request.post("http://localhost:5622/eddie/api/pipelines-v2/create-with-initial-display", {
        data: { createRequest: { name: "Builder port verification", parentFolder: "ri.compass.main.folder.proj-demo" } },
      });
      assert.equal(response.status(), 200);
      const created = await response.json();
      await page.goto(`http://localhost:5622/workspace/builder/${created.pipeline.rid}`);
      await page.waitForTimeout(6000);
      const editor = await page.locator("body").innerText();
      console.log(JSON.stringify({ editor, errors }));
      assert.ok(editor.includes("Builder port verification"));
      assert.ok(!editor.includes("Failed to initialize"));
      await page.reload();
      await page.waitForTimeout(5000);
      assert.ok((await page.locator("body").innerText()).includes("Builder port verification"));
      await page.goto("http://localhost:5622/workspace/builder");
      await page.getByRole("button", { name: "New pipeline", exact: true }).first().waitFor();
      assert.deepEqual(errors, []);
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
