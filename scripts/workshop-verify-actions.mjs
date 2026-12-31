import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import fs from "node:fs/promises";
import { capToken } from "./cap-token.cjs";

const { chromium } = playwright;
const origin = "http://127.0.0.1:6409";
const password = "workshoppass123";
const logPath = "/tmp/workshop-app-6409.log";

const readLog = async () => (await fs.readFile(logPath, "utf8").catch(() => "")).split("\n");
const newStubLines = (before, after) => after.filter((line) => line.includes("[stub]") && !before.includes(line));

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("requestfailed", (request) => failedRequests.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText ?? "failed"}`));

const login = await fetch(`${origin}/login/password`, {
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: JSON.stringify({ capToken: await capToken(origin), username: "admin", password }),
});
const sessionCookie = login.headers.getSetCookie().find((cookie) => cookie.startsWith("FOSSANTIR_SESSION="));
const [name, value] = sessionCookie.split(";")[0].split("=");
await context.addCookies([{ name, value, domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);

const before = await readLog();
await page.goto(`${origin}/workspace/module`, { waitUntil: "networkidle" });
await page.getByText('Create new module').first().click();
await page.waitForTimeout(1500);

const inputs = await page.locator('input').all();
if (inputs.length > 0) {
  await inputs[0].fill(`Workshop Scope ${Date.now()}`);
}
const blank = page.getByText('Blank module').first();
await blank.click();
await page.waitForLoadState('networkidle');
await page.waitForTimeout(3000);

const bodyText = await page.locator('body').innerText();
const buttons = await page.getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.textContent?.trim()).filter(Boolean));
const after = await readLog();
console.log(JSON.stringify({ bodyText, buttons, pageErrors, consoleErrors, failedRequests, stubLines: newStubLines(before, after) }, null, 2));
await browser.close();
