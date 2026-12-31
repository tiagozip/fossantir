import { chromium } from "playwright-core";
import { capToken } from "./cap-token.cjs";

const origin = process.env.ORIGIN ?? "http://127.0.0.1:7205";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD;
if (!password) throw new Error("FOSSANTIR_ADMIN_PASSWORD required");
const [analysis, workshop, graph] = process.argv.slice(2);

const pages = [
	["compass", "/workspace/compass/view/ri.compass.main.folder.airline-ops", ["aircraft", "flight_legs", "Delay analysis"]],
	["ontology", "/workspace/hubble", ["flight_legs"]],
	["contour", `/workspace/contour/view/${analysis}`, ["Delay analysis"]],
	["workshop", `/workspace/module/edit/${workshop}`, ["Ops control center"]],
	["vertex", `/workspace/vertex/graph/${graph}`, ["Fleet network"]],
	["map", "/workspace/map", []],
];

const browser = await chromium.launch();
const context = await browser.newContext();
const login = await context.request.post(`${origin}/login/password`, {
	headers: { origin },
	data: { capToken: await capToken(origin), username: "admin", password },
});
if (!login.ok()) throw new Error(`login ${login.status()}`);
const results = [];
for (const [app, path, needles] of pages) {
	const page = await context.newPage();
	const errors = [];
	page.on("pageerror", (err) => errors.push(String(err).slice(0, 160)));
	await page.goto(`${origin}${path}`, { waitUntil: "networkidle", timeout: 45000 }).catch((err) => errors.push(String(err).slice(0, 160)));
	await page.waitForTimeout(4000);
	const text = await page.evaluate(() => document.body.innerText);
	results.push({
		app,
		path,
		found: needles.filter((n) => text.includes(n)),
		missing: needles.filter((n) => !text.includes(n)),
		notFound: text.includes("Page not found"),
		chars: text.length,
		errors,
	});
	await page.close();
}
await browser.close();
console.log(JSON.stringify(results, null, 1));
