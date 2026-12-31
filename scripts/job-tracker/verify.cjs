const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    await page.route("**/*", (route) => new URL(route.request().url()).origin === "http://localhost:5513" ? route.continue() : route.abort());
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto("http://localhost:5513/workspace/job-tracker");
    await page.waitForTimeout(8000);
    const overview = await page.locator("body").innerText();
    if (!overview.includes("Your builds (8)") || !overview.includes("Succeeded")) throw new Error(overview);
    await page.getByText("Running", { exact: true }).click();
    await page.waitForTimeout(1000);
    const running = await page.locator("body").innerText();
    if (running.includes("1 of 1 jobs succeeded")) throw new Error(running);
    await page.getByText("Finished", { exact: true }).click();
    await page.getByText("products", { exact: true }).waitFor();
    await page.goto("http://localhost:5513/workspace/job-tracker/builds/ri.foundry.main.build.products-seed");
    await page.waitForTimeout(5000);
    const detail = await page.locator("body").innerText();
    console.log(JSON.stringify({ overview, running, detail, errors }));
    if (!detail.includes("products") || detail.includes("An error occurred") || errors.length) throw new Error("Job tracker verification failed");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
