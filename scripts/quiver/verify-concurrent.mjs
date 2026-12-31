import { createRequire } from "node:module";
import { capToken } from "../cap-token.cjs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const base = process.env.QUIVER_VERIFY_BASE ?? "http://localhost:5580";
const browser = await chromium.launch();
const errors = [];
const ctx = async (label) => {
	const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
	const login = await context.request.post(`${base}/login/password`, { headers: { origin: base }, data: { capToken: await capToken(base), username: "admin", password: process.env.QUIVER_VERIFY_PASSWORD } });
	if (!login.ok()) throw new Error(`login ${login.status()}`);
	const page = await context.newPage();
	page.on("pageerror", (e) => errors.push(`${label} pageerror ${e.message}`));
	page.on("console", (m) => { if (m.type() === "error") errors.push(`${label} console ${m.text()}`); });
	page.on("requestfailed", (r) => { if (r.failure()?.errorText !== "net::ERR_ABORTED") errors.push(`${label} failed ${r.url()} ${r.failure()?.errorText}`); });
	return page;
};
const dismiss = async (page) => {
	const later = page.getByRole("button", { name: "Maybe later", exact: true });
	try { await later.waitFor({ timeout: 8000 }); await later.click(); } catch {}
};
const saved = (page) => page.waitForResponse((r) => r.url().includes("/analysis/v1/update/") && r.ok());
try {
	const setup = await ctx("setup");
	await setup.goto(`${base}/workspace/quiver`);
	await setup.getByPlaceholder("Enter a name…").fill(`Concurrent ${Date.now()}`);
	await setup.getByRole("button", { name: "Create analysis", exact: true }).click();
	await setup.getByRole("button", { name: "Maybe later", exact: true }).click();
	await setup.getByRole("button", { name: "Add objects", exact: true }).click();
	await setup.getByPlaceholder("Search object types and objects…").fill("orders");
	await setup.getByText("Orders object type", { exact: true }).first().click();
	await setup.keyboard.press("Escape");
	await setup.getByText("Orders", { exact: true }).first().waitFor();
	await setup.waitForURL(/analysis=/);
	const s0 = saved(setup);
	await setup.getByRole("button", { name: "Save", exact: true }).click();
	await s0;
	const url = setup.url().split("&state=")[0];
	console.log("analysis", url);
	const a = await ctx("A");
	const b = await ctx("B");
	await a.goto(url);
	await dismiss(a);
	await b.goto(url);
	await dismiss(b);
	await a.getByText("Orders", { exact: true }).first().waitFor();
	await b.getByText("Orders", { exact: true }).first().waitFor();
	await a.getByText("Orders", { exact: true }).first().click();
	await a.getByRole("button", { name: "Visualize", exact: true }).click();
	await a.getByText("Bar plot by a property", { exact: true }).first().click();
	await a.getByText("Select…", { exact: true }).click();
	await a.getByText("Status", { exact: true }).click();
	await a.getByText("24 Orders", { exact: true }).waitFor();
	const sa = saved(a);
	await a.getByRole("button", { name: "Save", exact: true }).click();
	await sa;
	console.log("A saved bar chart");
	await b.getByText("Orders", { exact: true }).first().click();
	await b.getByRole("button", { name: "Visualize", exact: true }).click();
	await b.getByText("Line plot of an object set on a categorical property", { exact: true }).first().click();
	await b.getByText("Select…", { exact: true }).click();
	await b.getByText("Ordered at", { exact: true }).click();
	await b.getByText("24 Orders", { exact: true }).waitFor();
	const sb = saved(b);
	await b.getByRole("button", { name: "Save", exact: true }).click();
	await sb;
	console.log("B saved line chart");
	const c = await ctx("C");
	await c.goto(url);
	await dismiss(c);
	await c.getByText("Orders", { exact: true }).first().waitFor();
	await c.waitForTimeout(4000);
	const bar = await c.getByText("Bar plot of Orders by Status", { exact: true }).count();
	const line = await c.getByText("Line chart of Orders by Ordered at", { exact: true }).count();
	console.log(JSON.stringify({ bar, line }));
	if (bar > 0) {
		await c.getByText("Bar plot of Orders by Status", { exact: true }).first().click();
		await c.getByText("24 Orders", { exact: true }).waitFor();
	}
	if (line > 0) {
		await c.getByText("Line chart of Orders by Ordered at", { exact: true }).first().click();
		await c.getByText("24 Orders", { exact: true }).waitFor();
	}
	const banner = (page) => page.getByText("You are viewing an old version of the analysis", { exact: false }).first();
	await banner(b).waitFor({ timeout: 20000 });
	await banner(a).waitFor({ timeout: 20000 });
	console.log("stale banner shown to A and B");
	await a.getByText("Orders", { exact: true }).first().click();
	await a.getByRole("button", { name: "Visualize", exact: true }).click();
	await a.getByText("Bar plot by a property", { exact: true }).first().click();
	await a.getByText("Select…", { exact: true }).click();
	await a.getByText("Customer", { exact: false }).first().click();
	await a.getByText("24 Orders", { exact: true }).waitFor();
	const sa2 = saved(a);
	await a.getByRole("button", { name: "Save", exact: true }).click();
	await sa2;
	console.log("A saved second chart from stale tab");
	await b.getByRole("button", { name: "Load latest version", exact: true }).click();
	await b.waitForLoadState("load");
	await dismiss(b);
	await b.getByText("Orders", { exact: true }).first().waitFor();
	await b.waitForTimeout(4000);
	const after = {
		bar: await b.getByText("Bar plot of Orders by Status", { exact: true }).count(),
		line: await b.getByText("Line chart of Orders by Ordered at", { exact: true }).count(),
		customer: await b.getByText(/Bar plot of Orders by Customer/).count(),
	};
	await b.screenshot({ path: `${process.env.QUIVER_VERIFY_OUTPUT ?? "/tmp"}/quiver-concurrent.png` });
	console.log("after load latest", JSON.stringify(after));
	if (!after.bar || !after.line || !after.customer) process.exitCode = 1;
	const known = /Select group by to continue|SetResolvedGlobalSettingsAction/;
	const unexpected = errors.filter((error) => !known.test(error));
	console.log("unexpected errors", JSON.stringify(unexpected, null, 1));
	if (!bar || !line || unexpected.length) process.exitCode = 1;
} finally {
	await browser.close();
}
