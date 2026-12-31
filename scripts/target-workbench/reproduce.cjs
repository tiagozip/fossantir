const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch();
  try {
    for (const route of ["targetWorkbench", "target-workbench"]) {
      const page = await browser.newPage();
      const errors = [];
      const requests = new Set();
      await page.route("**/*", (request) => {
        if (new URL(request.request().url()).origin === "http://localhost:5420") {
          return request.continue();
        }
        return request.abort();
      });
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname.includes("/api/")) requests.add(url.pathname);
      });
      await page.goto(`http://localhost:5420/workspace/${route}`);
      await page.getByText("404: Page not found", { exact: true }).waitFor();
      console.log(
        JSON.stringify({
          route,
          application: await page
            .locator('meta[name="x-workspace-current-application-name"]')
            .getAttribute("content"),
          body: await page.locator("body").innerText(),
          errors,
          requests: [...requests],
        }),
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
