const { chromium } = require("/srv/fossantir/har/shim-swarm/tools/node_modules/playwright");
const { capToken } = require("../cap-token.cjs");

const baseURL = process.env.BASE_URL ?? "http://127.0.0.1:6355";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD;

if (!password) {
  throw new Error("PASSWORD env var is required");
}

const origin = baseURL;

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();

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

  page.on("requestfailed", async (req) => {
    const failure = req.failure()?.errorText;
    if (failure === "net::ERR_ABORTED") {
      return;
    }
    failedRequests.push({ url: req.url(), failure });
  });

  const login = await page.request.post(`${baseURL}/login/password`, {
    headers: { origin },
    data: { capToken: await capToken(baseURL), username, password },
  });

  const setCookie = login.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie");
  if (setCookie.length === 0) {
    throw new Error("login response missing set-cookie");
  }

  const cookies = setCookie
    .map((h) => h.value.split(";")[0])
    .map((pair) => {
      const [name, ...rest] = pair.split("=");
      return { name, value: rest.join("=") };
    });

  await page.context().addCookies(cookies.map((c) => ({ ...c, url: baseURL })));


  if (!login.ok()) {
    throw new Error(`login failed: ${login.status()} ${await login.text()}`);
  }

  await page.goto(`${baseURL}/workspace/module`, { waitUntil: "networkidle" });

  const title = await page.title();
  const text = await page.locator("body").innerText();

  await browser.close();

  const problems = {
    pageErrors,
    consoleErrors,
    failedRequests,
  };

  const hasProblems =
    pageErrors.length > 0 || consoleErrors.length > 0 || failedRequests.length > 0;

  if (hasProblems) {
    console.error(JSON.stringify({ title, problems }, null, 2));
    process.exit(1);
  }

  if (!text.includes("Workshop")) {
    console.error(JSON.stringify({ title, snippet: text.slice(0, 500) }, null, 2));
    process.exit(1);
  }

  console.log(JSON.stringify({ ok: true, title }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
