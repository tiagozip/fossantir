import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const { chromium } = playwright;

const baseURL = process.env.BASE_URL ?? "http://127.0.0.1:6404";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD;

if (!password) {
  throw new Error("PASSWORD env var is required");
}

const errors = {
  pageErrors: [],
  consoleErrors: [],
  failedRequests: [],
};

const browser = await chromium.launch();
const context = await browser.newContext({
  baseURL,
  ignoreHTTPSErrors: true,
});

const requestContext = context.request;
const loginResp = await requestContext.post(`${baseURL}/login/password`, {
  headers: {
    origin: baseURL,
    "content-type": "application/json",
  },
  data: {
    capToken: await capToken(baseURL),
    username,
    password,
  },
});

if (!loginResp.ok()) {
  throw new Error(`login failed: ${loginResp.status()} ${await loginResp.text()}`);
}

const page = await context.newPage();
page.on("pageerror", (err) => errors.pageErrors.push(String(err)));
page.on("console", (msg) => {
  if (msg.type() === "error") {
    errors.consoleErrors.push(msg.text());
  }
});
page.on("requestfailed", (req) => {
  errors.failedRequests.push({ url: req.url(), failure: req.failure() });
});

await page.goto(`${baseURL}/workspace/value-types-manager`, {
  waitUntil: "networkidle",
});

await page.waitForTimeout(1000);

const status = page.url().includes("/workspace/value-types-manager") ? "ok" : "redirected";
console.log(JSON.stringify({ status, finalUrl: page.url(), ...errors }, null, 2));

await page.close();
await context.close();
await browser.close();
