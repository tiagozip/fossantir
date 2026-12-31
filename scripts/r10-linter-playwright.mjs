import { chromium } from "playwright-core";
import { capToken } from "./cap-token.cjs";

const ORIGIN = process.env.ORIGIN ?? "http://127.0.0.1:7130";
const PASSWORD = process.env.PASSWORD;
if (!PASSWORD) throw new Error("PASSWORD env var required");

const browser = await chromium.launch();
const page = await browser.newPage();
const pageErrors = [];
const missing = [];
const apiErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err)));
page.on("response", (res) => {
	const url = res.url();
	if (res.status() < 400) return;
	if (url.includes("content-addressable-storage")) missing.push(`${res.status()} ${url.split("/").pop()}`);
	if (url.includes("/api/")) apiErrors.push(`${res.status()} ${url}`);
});
const login = await page.request.post(`${ORIGIN}/login/password`, {
	headers: { origin: ORIGIN },
	data: { capToken: await capToken(ORIGIN), username: "admin", password: PASSWORD },
});
if (!login.ok()) throw new Error(`login failed ${login.status()}`);
const views = {};
for (const path of (process.env.PATHS ?? "/workspace/linter").split(",")) {
	await page.goto(`${ORIGIN}${path}`, { waitUntil: "networkidle" });
	await page.waitForTimeout(3000);
	views[path] = { url: page.url(), text: (await page.innerText("body")).replace(/\s+/g, " ").slice(0, 700) };
}
for (const [index, label] of ["resilience", "savings"].entries()) {
	await page.goto(`${ORIGIN}/workspace/linter`, { waitUntil: "networkidle" });
	await page.getByText(/View \d+ recommendations/).nth(index).click();
	await page.waitForLoadState("networkidle");
	await page.waitForTimeout(3000);
	const list = { url: page.url(), text: (await page.innerText("body")).replace(/\s+/g, " ").slice(0, 900) };
	await page.getByText("Products daily refresh").first().click();
	await page.waitForTimeout(3000);
	views[label] = { list, opened: { url: page.url(), text: (await page.innerText("body")).replace(/\s+/g, " ").slice(-900) } };
}
console.log(JSON.stringify({ pageErrors, missing: [...new Set(missing)], apiErrors: [...new Set(apiErrors)], views }, null, 2));
await browser.close();
