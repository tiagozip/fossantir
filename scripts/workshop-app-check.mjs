import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import fs from "node:fs/promises";
import { capToken } from "./cap-token.cjs";

const { chromium } = playwright;
const origin = "http://127.0.0.1:6409";
const password = "workshoppass123";
const logPath = "/tmp/workshop-app-6409.log";

const readStubLines = async () => {
  const text = await fs.readFile(logPath, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line.includes("[stub]"));
};

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("requestfailed", (request) => {
  failedRequests.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText ?? "failed"}`);
});

const login = await fetch(`${origin}/login/password`, {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ capToken: await capToken(origin), username: "admin", password }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const setCookies = login.headers.getSetCookie();
const sessionCookie = setCookies.find((cookie) => cookie.startsWith("FOSSANTIR_SESSION="));
if (!sessionCookie) throw new Error(`missing session cookie: ${setCookies.join(" | ")}`);
const pair = sessionCookie.split(";")[0];
const [name, value] = pair.split("=");
await context.addCookies([{ name, value, domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);

const before = await readStubLines();
await page.goto(`${origin}/workspace/module`, { waitUntil: "networkidle" });
await page.waitForTimeout(2000);
const homeText = await page.locator("body").innerText();
const after = await readStubLines();
console.log(JSON.stringify({ homeText, pageErrors, consoleErrors, failedRequests, stubLines: after.slice(before.length) }, null, 2));
await browser.close();
