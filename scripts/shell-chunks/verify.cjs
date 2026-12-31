const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
const { shellChunkHashes } = require("./hashes.cjs");
const { capToken } = require("../cap-token.cjs");

const [base, username, password, app, route] = process.argv.slice(2);

const run = async () => {
	const origin = new URL(base).origin;
	const login = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username, password }),
	});
	const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]);
	const browser = await chromium.launch();
	const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
	await context.addCookies(cookie.map((c) => ({ name: c.split("=")[0], value: c.slice(c.indexOf("=") + 1), url: origin })));
	const page = await context.newPage();

	const errors = [];
	const broken = new Set();
	const served = new Set();
	page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
	page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)));
	page.on("response", (r) => {
		if (!r.url().includes("/assets/content-addressable-storage/")) return;
		const name = r.url().split("/").pop().replace(/\.js$/, "");
		if (r.status() >= 400) broken.add(`${r.status()} ${name}`);
		else served.add(name);
	});

	await page.goto(`${origin}${route}`, { waitUntil: "load" }).catch(() => {});
	await page.waitForTimeout(5000);
	const opened = {};
	for (const label of ["Notifications", "AIP Assist"]) {
		const button = page.locator(`[role=button]:has-text("${label}")`).first();
		if (!(await button.count())) continue;
		const before = await page.evaluate(() => document.body.innerHTML.length);
		await button.click({ timeout: 5000 }).catch(() => {});
		await page.waitForTimeout(3500);
		opened[label] = (await page.evaluate(() => document.body.innerHTML.length)) - before;
		await page.keyboard.press("Escape").catch(() => {});
		await page.waitForTimeout(600);
	}

	const patched = shellChunkHashes[app] ?? {};
	const unused = Object.entries(patched)
		.filter(([, hash]) => !served.has(hash))
		.map(([chunk]) => chunk);
	const result = {
		route,
		rootHtml: await page.evaluate(() => document.getElementById("root")?.innerHTML.length ?? -1),
		opened,
		patchedServed: Object.entries(patched).filter(([, hash]) => served.has(hash)).map(([chunk]) => chunk),
		patchedUnused: unused,
		broken: [...broken],
		errors: [...new Set(errors)].slice(0, 5),
	};
	await page.screenshot({ path: `/tmp/verify-${app}.png` });
	await browser.close();
	console.log(JSON.stringify(result, null, 1));
	const ok =
		!result.broken.length &&
		!result.errors.length &&
		result.rootHtml > 10000 &&
		Object.values(opened).every((delta) => delta > 0) &&
		Object.keys(opened).length === 2;
	console.log(ok ? "PASS" : "FAIL");
	if (!ok) process.exitCode = 1;
};

run();
