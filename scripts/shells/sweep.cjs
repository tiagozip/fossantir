const { readFileSync, statSync } = require("node:fs");
const playwrightModule = () => {
	const wanted = process.env.PLAYWRIGHT_MODULE;
	if (!wanted) return "playwright-core";
	try {
		require.resolve(wanted);
		return wanted;
	} catch {
		return "playwright-core";
	}
};
const { chromium } = require(playwrightModule());
const { capToken } = require("../cap-token.cjs");

const [base, username, password, ...routes] = process.argv.slice(2);

const readSettled = async (page, read) => {
	for (let attempt = 0; attempt < 5; attempt++) {
		try {
			return await page.evaluate(read);
		} catch (error) {
			if (!String(error.message).includes("Execution context was destroyed")) throw error;
			await page.waitForTimeout(2000);
		}
	}
	throw new Error("the page kept navigating");
};

const run = async () => {
	const origin = new URL(base).origin;
	const login = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username, password }),
	});
	const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]);
	const browser = await chromium.launch();
	const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: process.env.SWEEP_LOCALE ?? "en-US" });
	await context.addCookies(
		cookie.map((c) => ({ name: c.split("=")[0], value: c.slice(c.indexOf("=") + 1), url: origin })),
	);
	const results = [];
	for (const route of routes) {
		const logStart = process.env.SWEEP_LOG ? statSync(process.env.SWEEP_LOG).size : 0;
		const page = await context.newPage();
		const errors = [];
		const failed = [];
		const consoleErrors = [];
		page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
		page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text().slice(0, 200)));
		page.on("response", (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`));
		await page.goto(`${origin}${route}`, { waitUntil: "load" }).catch(() => {});
		await page.waitForTimeout(6000);
		const text = await readSettled(page, () => document.body.innerText.replace(/\s+/g, " ").slice(0, 300));
		const rootHtml = await readSettled(page, () => document.getElementById("root")?.innerHTML.length ?? -1);
		await page.screenshot({ path: `/tmp/sweep-${route.replace(/\W+/g, "_").slice(0, 80)}.png` });
		const stubs = process.env.SWEEP_LOG
			? [...new Set(readFileSync(process.env.SWEEP_LOG, "utf8").slice(logStart).split("\n").filter((l) => l.includes("[stub]")).map((l) => l.slice(l.indexOf("[stub]") + 7).split("?")[0]))]
			: [];
		const chunk404 = new Set(failed.filter((f) => f.startsWith("404") && f.includes("/assets/content-addressable-storage/"))).size;
		results.push({ route, title: await page.title(), rootHtml, text, errors, consoleErrors: consoleErrors.length, consoleSample: consoleErrors.slice(0, 3), chunk404, stubs, failed: [...new Set(failed)].slice(0, 12) });
		await page.close();
	}
	await browser.close();
	console.log(JSON.stringify(results, null, 1));
};

run();
