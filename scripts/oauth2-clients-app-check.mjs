import pw from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const { chromium } = pw;

const baseURL = process.env.BASE_URL ?? "http://localhost:6326";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD;

if (!password) {
  throw new Error("set PASSWORD env var");
}

const origin = baseURL;

const run = async () => {
  const errors = [];
  const consoleErrors = [];
  const failedRequests = [];

  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();

  page.on("pageerror", (err) => {
    errors.push(String(err));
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
      failure: req.failure()?.errorText,
    });
  });

  const loginRes = await page.request.post(`${baseURL}/login/password`, {
    data: { capToken: await capToken(baseURL), username, password },
    headers: { origin },
  });

  if (!loginRes.ok()) {
    throw new Error(`login failed: ${loginRes.status()} ${await loginRes.text()}`);
  }

  await page.goto(`${baseURL}/workspace/oauth2-clients?code=abc&state=def`, {
    waitUntil: "networkidle",
  });

  await page.waitForTimeout(1500);

  const url = page.url();
  await browser.close();

  return { url, errors, consoleErrors, failedRequests };
};

const result = await run();
console.log(JSON.stringify(result, null, 2));
process.exit(result.errors.length || result.consoleErrors.length ? 1 : 0);
