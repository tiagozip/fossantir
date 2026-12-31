import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const { chromium } = playwright;

const origin = process.env.ORIGIN ?? "http://127.0.0.1:6294";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD ?? "pw-r4-data-health-1";

const run = async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();

  context.on("page", (page) => {
    page.on("pageerror", (err) => console.error("[pageerror]", err));
    page.on("console", (msg) => console.error(`[console:${msg.type()}]`, msg.text()));
    page.on("requestfailed", (req) =>
      console.error("[requestfailed]", req.method(), req.url(), req.failure()?.errorText),
    );
    page.on("response", (res) => {
      if (res.status() >= 400) console.error("[http]", res.status(), res.url());
    });
  });

  const api = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { origin } });
  const login = await api.post("/login/password", {
    data: { capToken: await capToken(origin), username, password },
  });
  if (!login.ok()) throw new Error(`login failed ${login.status()} ${await login.text()}`);

  const storage = await context.storageState();
  await context.addCookies(storage.cookies);

  const page = await context.newPage();
  await page.goto(`${origin}/workspace/data-health`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);

  await browser.close();
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
