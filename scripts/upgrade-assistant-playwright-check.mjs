import playwright from "/srv/fossantir/har/shim-swarm/tools/node_modules/playwright/index.js";
import { capToken } from "./cap-token.cjs";

const { chromium } = playwright;

const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:6349";
const username = process.env.USERNAME ?? "admin";
const password = process.env.PASSWORD ?? "pw-6349-ua";

const origin = baseUrl;

const browser = await chromium.launch();
const page = await browser.newPage();

page.on("pageerror", (err) => {
	console.error("[pageerror]", err);
});
page.on("console", (msg) => {
	const text = msg.text();
	if (msg.type() === "error") console.error(`[console:${msg.type()}]`, text);
});
page.on("requestfailed", (req) => {
	console.error("[requestfailed]", req.method(), req.url(), req.failure()?.errorText);
});

const login = await page.request.post(`${baseUrl}/login/password`, {
	data: { capToken: await capToken(baseUrl), username, password },
	headers: { origin },
});
if (!login.ok()) {
	throw new Error(`login failed: ${login.status()} ${await login.text()}`);
}

await page.goto(`${baseUrl}/workspace/upgrade-assistant/`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

await page.goto(
	`${baseUrl}/workspace/upgrade-assistant/details/ri.interventions.main.intervention.python-39-upgrade/resources`,
	{ waitUntil: "networkidle" },
);
await page.waitForTimeout(1500);

await page.goto(
	`${baseUrl}/workspace/upgrade-assistant/operator/details/ri.interventions.main.intervention.python-39-upgrade/resources`,
	{ waitUntil: "networkidle" },
);
await page.waitForTimeout(1500);

await browser.close();
