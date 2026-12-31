const playwright = require("/srv/fossantir/har/shim-swarm/tools/node_modules/playwright");
const { capToken } = require("./cap-token.cjs");

const origin = "http://localhost:6380";
const username = "admin";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD;

if (!password) {
  throw new Error("Set FOSSANTIR_ADMIN_PASSWORD in the environment before running");
}

const collect = (label) => {
  const lines = [];
  return {
    push: (msg) => {
      lines.push(msg);
    },
    flush: () => {
      if (lines.length === 0) return;
      console.log(`\n== ${label} (${lines.length}) ==`);
      for (const line of lines) {
        console.log(line);
      }
    },
  };
};

(async () => {
  const browser = await playwright.chromium.launch();
  const context = await browser.newContext();

  const page = await context.newPage();

  const consoleMessages = collect("console");
  const pageErrors = collect("pageerror");
  const failedRequests = collect("failed requests");

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleMessages.push(`${msg.type()}: ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(String(err));
  });
  page.on("requestfailed", (req) => {
    failedRequests.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`);
  });

  const res = await context.request.post(`${origin}/login/password`, {
    data: { capToken: await capToken(origin), username, password },
    headers: { origin },
  });

  if (!res.ok()) {
    throw new Error(`/login/password failed: ${res.status()} ${await res.text()}`);
  }

  await page.goto(`${origin}/workspace/narrative`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);

  console.log(`loaded: ${page.url()}`);

  consoleMessages.flush();
  pageErrors.flush();
  failedRequests.flush();

  await browser.close();
})();
