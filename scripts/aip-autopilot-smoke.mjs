import pw from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const { chromium } = pw;

const origin = process.env.ORIGIN ?? "http://127.0.0.1:6276";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD;

if (!password) {
  throw new Error("PASSWORD env var is required");
}

const browser = await chromium.launch();
const page = await browser.newPage();

const errors = [];
page.on("pageerror", (err) => {
  errors.push({ type: "pageerror", message: String(err) });
});
page.on("console", (msg) => {
  if (msg.type() === "error") {
    errors.push({ type: "console", message: msg.text() });
  }
});
page.on("requestfailed", (req) => {
  errors.push({
    type: "requestfailed",
    url: req.url(),
    method: req.method(),
    failure: req.failure()?.errorText,
  });
});

await page.request.post(`${origin}/login/password`, {
  headers: { origin },
  data: { capToken: await capToken(origin), username, password },
});

await page.goto(`${origin}/workspace/aip-autopilot`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(4000);

console.log(JSON.stringify({ errors }, null, 2));

await browser.close();
