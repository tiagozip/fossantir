import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const baseURL = process.env.BASE_URL ?? "http://127.0.0.1:6308";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD ?? "pw-6308-linter";

const origin = baseURL;

const stubLines = [];

const main = async () => {
  const browser = await playwright.chromium.launch();
  const page = await browser.newPage();

  page.on("console", (msg) => {
    const text = msg.text();
    if (msg.type() === "error") {
      console.error(`[console:${msg.type()}] ${text}`);
    }
  });

  page.on("pageerror", (err) => {
    console.error(`[pageerror] ${err?.stack ?? err}`);
  });

  page.on("requestfailed", (req) => {
    const failure = req.failure();
    console.error(`[requestfailed] ${req.method()} ${req.url()} ${failure?.errorText ?? ""}`);
  });

  const loginResp = await fetch(`${baseURL}/login/password`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
    },
    body: JSON.stringify({ capToken: await capToken(baseURL), username, password }),
  });

  if (!loginResp.ok) {
    throw new Error(`login failed: ${loginResp.status} ${await loginResp.text()}`);
  }

  const setCookie = loginResp.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("login did not return a set-cookie header");
  }

  const cookieKV = setCookie.split(";")[0];
  const [name, value] = cookieKV.split("=");
  await page.context().addCookies([
    {
      name,
      value,
      url: baseURL,
    },
  ]);

  await page.goto(`${baseURL}/workspace/linter`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);

  await page.goto(`${baseURL}/workspace/linter/impact`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);

  const logResp = await fetch(`${baseURL}/__internal/logs/stubs`, {
    headers: { origin },
  });
  if (logResp.ok) {
    const lines = await logResp.json();
    for (const line of lines) {
      stubLines.push(line);
    }
  }

  await browser.close();

  if (stubLines.length > 0) {
    console.log("[stubbed calls]");
    for (const line of stubLines) {
      console.log(line);
    }
    process.exitCode = 2;
  } else {
    console.log("ok: no stubbed calls recorded");
  }
};

await main();
