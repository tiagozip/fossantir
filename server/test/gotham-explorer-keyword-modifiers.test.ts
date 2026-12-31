import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { decodePath, describeStep, filterStep, type Step } from "../../web/gotham/explorer-path";

const rides = [
	{ __apiName: "rides", __primaryKey: "1", name: "Yellow cab pickup", borough: "Manhattan" },
	{ __apiName: "rides", __primaryKey: "2", name: "Yellow cabin shuttle", borough: "Brooklyn" },
	{ __apiName: "rides", __primaryKey: "3", name: "Green cab service", borough: "Queens" },
	{ __apiName: "rides", __primaryKey: "4", name: "Cab yellow express", borough: "Bronx" },
	{ __apiName: "rides", __primaryKey: "5", name: "Metro bus", borough: "Staten Island" },
];

const ids = (step: Step) => filterStep(rides, step).map((o) => o.__primaryKey);

test("keyword modifiers negate, prefix-match and phrase-match a committed keyword step", () => {
	expect(ids({ kind: "keyword", text: "yellow cab" })).toEqual(["1", "2", "3", "4"]);
	expect(ids({ kind: "keyword", text: "yellow cab", exact: true })).toEqual(["1", "2"]);
	expect(ids({ kind: "keyword", text: "yellow cab", exact: true, not: true })).toEqual(["3", "4", "5"]);
	expect(ids({ kind: "keyword", text: "cabi", prefix: true })).toEqual(["2"]);
	expect(ids({ kind: "keyword", text: "cabi" })).toEqual(["2"]);
	expect(ids({ kind: "keyword", text: "metr", prefix: true })).toEqual(["5"]);
	expect(ids({ kind: "keyword", text: "etro", prefix: true })).toEqual([]);
	expect(ids({ kind: "keyword", text: "Queens", not: true })).toEqual(["1", "2", "4", "5"]);
	expect(describeStep({ kind: "keyword", text: "cab", not: true, prefix: true }, String)).toBe('Removing objects with keywords starting with "cab"');
	expect(describeStep({ kind: "keyword", text: "yellow cab", exact: true }, String)).toBe('Keeping objects with keywords exactly "yellow cab"');
	expect(decodePath(JSON.stringify([{ kind: "keyword", text: "cab", not: "yes" }, { kind: "keyword", text: "cab", exact: true }]))).toEqual([{ kind: "keyword", text: "cab", exact: true }]);
});

test("keyword steps combine terms with And and Or, each with its own modifiers", () => {
	const base = { kind: "keyword", text: "yellow" } as const;
	expect(ids({ ...base, op: "or", more: [{ text: "metro" }] })).toEqual(["1", "2", "4", "5"]);
	expect(ids({ ...base, op: "and", more: [{ text: "yellow cab", exact: true, not: true }] })).toEqual(["4"]);
	expect(ids({ ...base, op: "and", more: [{ text: "queens" }] })).toEqual([]);
	expect(ids({ kind: "keyword", text: "met", prefix: true, op: "or", more: [{ text: "green", prefix: true }] })).toEqual(["3", "5"]);
	expect(describeStep({ ...base, op: "and", more: [{ text: "cab", not: true }] }, String)).toBe('Keeping objects with keywords "yellow" and not "cab"');
	expect(describeStep({ ...base, op: "or", more: [{ text: "metro", prefix: true }] }, String)).toBe('Keeping objects with keywords "yellow" or starting with "metro"');
	expect(decodePath(JSON.stringify([{ ...base, op: "xor", more: [] }, { ...base, more: [{ text: 4 }] }, { ...base, op: "or", more: [{ text: "metro" }] }]))).toEqual([{ ...base, op: "or", more: [{ text: "metro" }] }]);
});

test("a keyword term can be scoped to one property", () => {
	const base = { kind: "keyword", text: "cab", property: "name" } as const;
	expect(ids(base)).toEqual(["1", "2", "3", "4"]);
	expect(ids({ kind: "keyword", text: "queens", property: "name" })).toEqual([]);
	expect(ids({ kind: "keyword", text: "queens", property: "borough" })).toEqual(["3"]);
	expect(ids({ kind: "keyword", text: "queens" })).toEqual(["3"]);
	expect(ids({ kind: "keyword", text: "yellow", property: "name", op: "and", more: [{ text: "manhattan", property: "borough" }] })).toEqual(["1"]);
	expect(ids({ kind: "keyword", text: "yellow", property: "name", op: "or", more: [{ text: "queens" }] })).toEqual(["1", "2", "3", "4"]);
	expect(ids({ kind: "keyword", text: "yellow", property: "borough", not: true })).toEqual(["1", "2", "3", "4", "5"]);
	expect(describeStep({ ...base, exact: true }, (key) => key.toUpperCase())).toBe('Keeping objects with keywords in NAME exactly "cab"');
	expect(decodePath(JSON.stringify([{ ...base, property: 4 }, base]))).toEqual([base]);
});

test("clicking a keyword step opens Is not, Starts with and Exact toggles that refilter and persist", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text());
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "rides", displayName: "Ride", pluralDisplayName: "Rides", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Service", dataType: { type: "string" } }, borough: { displayName: "Borough", dataType: { type: "string" } } } }] });
			if (path.includes("/objects/")) return Response.json({ data: rides, totalCount: String(rides.length) });
			if (path.startsWith("/gotham/api/") || path.includes("/outgoingLinkTypes")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		page.setDefaultTimeout(90_000);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=rides`, { waitUntil: "domcontentloaded" });
		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("yellow cab");
		await search.press("Enter");
		const count = page.locator(".gx-xp-count").first();
		await expect(count.textContent()).resolves.toContain("5 > 4");
		const pill = page.getByRole("button", { name: 'Keeping objects with keywords "yellow cab"' });
		await pill.click();
		await page.getByText("Exact", { exact: true }).click();
		await page.getByRole("button", { name: 'Keeping objects with keywords exactly "yellow cab"' }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("5 > 2"));
		await page.getByText("Is not", { exact: true }).click();
		await page.getByRole("button", { name: 'Removing objects with keywords exactly "yellow cab"' }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("5 > 3"));
		const saved = decodePath(new URL(page.url()).searchParams.get("path"));
		expect(saved).toEqual([{ kind: "keyword", text: "yellow cab", not: true, exact: true }]);
		await page.getByText("Starts with", { exact: true }).click();
		await page.getByRole("button", { name: 'Removing objects with keywords starting with "yellow cab"' }).waitFor();
		expect(decodePath(new URL(page.url()).searchParams.get("path"))).toEqual([{ kind: "keyword", text: "yellow cab", not: true, prefix: true }]);
		const keyword = page.getByRole("textbox", { name: "Keyword" });
		await keyword.fill("metro");
		await keyword.press("Enter");
		await page.getByRole("button", { name: 'Removing objects with keywords starting with "metro"' }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("5 > 4"));
		await page.getByText("Is not", { exact: true }).click();
		await page.getByRole("button", { name: 'Keeping objects with keywords starting with "metro"' }).waitFor();
		await page.getByLabel("Search in").selectOption("borough");
		await page.getByRole("button", { name: 'Keeping objects with keywords in Borough starting with "metro"' }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("5 > 0"));
		await page.getByLabel("Search in").selectOption("");
		await page.getByRole("button", { name: 'Keeping objects with keywords starting with "metro"' }).waitFor();
		await page.getByRole("button", { name: "Or", exact: true }).click();
		const added = page.getByRole("textbox", { name: "New keyword" });
		await added.fill("bus");
		await added.press("Enter");
		await page.getByRole("button", { name: 'Keeping objects with keywords starting with "metro" or "bus"' }).waitFor();
		const flip = page.getByRole("button", { name: "Change Or to And" });
		await flip.click();
		await page.getByRole("button", { name: 'Keeping objects with keywords starting with "metro" and "bus"' }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("5 > 1"));
		expect(decodePath(new URL(page.url()).searchParams.get("path"))).toEqual([{ kind: "keyword", text: "metro", prefix: true, op: "and", more: [{ text: "bus" }] }]);
		await page.keyboard.press("Escape");
		for (let n = 0; n < 5; n++) await page.getByRole("button", { name: "Undo" }).click();
		await page.getByRole("button", { name: 'Removing objects with keywords starting with "metro"' }).waitFor();
		expect(await page.getByRole("button", { name: "Undo" }).isDisabled()).toBe(true);
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: 'Removing objects with keywords starting with "metro"' }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("5 > 4"));
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
