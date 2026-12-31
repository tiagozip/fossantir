import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const ORIGIN = process.env.ORIGIN ?? "http://127.0.0.1:6313";
const USERNAME = process.env.USERNAME ?? "admin";
const PASSWORD = process.env.PASSWORD ?? process.env.FOSSANTIR_ADMIN_PASSWORD;

if (!PASSWORD) {
  throw new Error("PASSWORD env var required");
}

const run = async () => {
  const browser = await playwright.chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];

  page.on("pageerror", (err) => {
    pageErrors.push(String(err));
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  page.on("requestfailed", (req) => {
    failedRequests.push({
      url: req.url(),
      method: req.method(),
      failure: req.failure(),
    });
  });

  const loginResp = await page.request.post(`${ORIGIN}/login/password`, {
    headers: { origin: ORIGIN },
    data: {
      capToken: await capToken(ORIGIN),
      username: USERNAME,
      password: PASSWORD,
    },
  });

  if (!loginResp.ok()) {
    throw new Error(`login failed: ${loginResp.status()} ${await loginResp.text()}`);
  }

  await page.goto(`${ORIGIN}/workspace/map`, { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);

  const report = {
    origin: ORIGIN,
    url: page.url(),
    pageErrors,
    consoleErrors,
    failedRequests,
  };

  console.log(JSON.stringify(report, null, 2));
  await browser.close();
};

await run();
