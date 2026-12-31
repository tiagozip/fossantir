import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const ORIGIN = process.env.ORIGIN ?? "http://127.0.0.1:6322";
const USERNAME = process.env.USERNAME ?? "admin";
const PASSWORD = process.env.PASSWORD ?? "r4monocle1_pw";

const url = new URL("/workspace/monocle", ORIGIN).toString();

const browser = await playwright.chromium.launch({ headless: true });
const page = await browser.newPage();

page.on("pageerror", (err) => {
  console.error("[pageerror]", err);
});
page.on("console", (msg) => {
  const type = msg.type();
  if (type === "error" || type === "warning") {
    console.error(`[console.${type}]`, msg.text());
  }
});
page.on("requestfailed", (req) => {
  console.error("[requestfailed]", req.method(), req.url(), req.failure());
});

const loginRes = await page.request.post(new URL("/login/password", ORIGIN).toString(), {
  headers: { origin: ORIGIN },
  data: { capToken: await capToken(ORIGIN), username: USERNAME, password: PASSWORD },
});
if (!loginRes.ok()) {
  throw new Error(`login failed: ${loginRes.status()} ${await loginRes.text()}`);
}

await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(8000);

await browser.close();
