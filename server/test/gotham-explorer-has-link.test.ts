import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import type { LinkType } from "../../web/gotham/api";
import { decodePath, describeStep, linkMap, runPath } from "../../web/gotham/explorer-path";

const people = [
	{ __apiName: "people", __primaryKey: "p1", name: "Anja", org: "o1" },
	{ __apiName: "people", __primaryKey: "p2", name: "Joris", org: null },
	{ __apiName: "people", __primaryKey: "p3", name: "Mia", org: "o2" },
	{ __apiName: "people", __primaryKey: "p4", name: "Lars", org: "gone" },
];
const orgs = [
	{ __apiName: "orgs", __primaryKey: "o1", name: "North", country: "Norway" },
	{ __apiName: "orgs", __primaryKey: "o2", name: "South", country: "Spain" },
	{ __apiName: "orgs", __primaryKey: "o3", name: "Empty", country: "Norway" },
];
const loader = {
	objects: async (type: string) => (type === "people" ? people : orgs),
	links: async (type: string) => (type === "people" ? [{ apiName: "employer", displayName: "Employer", objectTypeApiName: "orgs", foreignKeyPropertyApiName: "org" } as LinkType] : [{ apiName: "staff", displayName: "Staff", objectTypeApiName: "people" } as LinkType]),
	linked: async () => [],
};

test("has link steps keep objects with or without a link through foreign keys, reverse keys and link lookups", async () => {
	const has = { kind: "has", link: "employer", label: "Employer", to: "orgs" } as const;
	expect((await runPath("people", [has], loader)).objs.map((o) => o.__primaryKey)).toEqual(["p1", "p3"]);
	const without = await runPath("people", [{ ...has, without: true }], loader);
	expect(without.objs.map((o) => o.__primaryKey)).toEqual(["p2", "p4"]);
	expect(without.counts).toEqual([[4, 2]]);
	const reverse = await runPath("orgs", [{ kind: "has", link: "staff", label: "Staff", to: "people" }], { ...loader, links: async (type: string) => (type === "orgs" ? [{ apiName: "staff", displayName: "Staff", objectTypeApiName: "people" } as LinkType] : [{ apiName: "employer", objectTypeApiName: "orgs", foreignKeyPropertyApiName: "org" } as LinkType]) });
	expect(reverse.objs.map((o) => o.__primaryKey)).toEqual(["o1", "o2"]);
	const calls: string[] = [];
	const lookup = await runPath("orgs", [{ kind: "has", link: "staff", label: "Staff", to: "people", without: true }], { ...loader, links: async (type: string) => (type === "orgs" ? [{ apiName: "staff", objectTypeApiName: "people" } as LinkType] : []), linked: async (_t: string, pk: string) => { calls.push(pk); return pk === "o2" ? [people[2]] : []; } });
	expect(calls.sort()).toEqual(["o1", "o2", "o3"]);
	expect(lookup.objs.map((o) => o.__primaryKey)).toEqual(["o1", "o3"]);
	expect(lookup.type).toBe("orgs");
	expect(describeStep({ ...has, without: true }, String)).toBe("Keeping objects without linked Employer");
	expect(decodePath(JSON.stringify([{ ...has, without: "no" }, { kind: "has", link: "employer" }, has]))).toEqual([has]);
});

test("linkedTo steps keep or exclude objects linked to chosen objects", async () => {
	const step = { kind: "linkedTo", link: "employer", label: "Employer", to: "orgs", keys: ["o2"], titles: ["South"] } as const;
	expect((await runPath("people", [step], loader)).objs.map((o) => o.__primaryKey)).toEqual(["p3"]);
	expect((await runPath("people", [{ ...step, exclude: true }], loader)).objs.map((o) => o.__primaryKey)).toEqual(["p1", "p2", "p4"]);
	expect((await runPath("people", [{ ...step, keys: ["o1", "o2"], titles: ["North", "South"] }], loader)).objs.map((o) => o.__primaryKey)).toEqual(["p1", "p3"]);
	const byCountry = { ...step, keys: ["Norway"], titles: ["Norway"], property: "country", propertyLabel: "Country" };
	expect((await runPath("people", [byCountry], loader)).objs.map((o) => o.__primaryKey)).toEqual(["p1"]);
	expect((await runPath("people", [{ ...byCountry, exclude: true }], loader)).objs.map((o) => o.__primaryKey)).toEqual(["p2", "p3", "p4"]);
	expect(describeStep(byCountry, String)).toBe("Keeping objects with Employer Country matching any of Norway");
	expect(decodePath(JSON.stringify([{ ...byCountry, property: 3 }]))).toEqual([]);
	const map = await linkMap("people", people, "employer", loader);
	expect([...map.bySource]).toEqual([["p1", ["o1"]], ["p3", ["o2"]]]);
	expect(describeStep({ ...step, exclude: true }, String)).toBe("Removing objects with Employer matching any of South");
	expect(decodePath(JSON.stringify([{ ...step, titles: [] }, { ...step, keys: [] }, { ...step, exclude: 1 }, step]))).toEqual([step]);
});

test("right-clicking a linked object type filters by link presence without pivoting", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text());
	const types = [
		{ apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, org: { displayName: "Org", dataType: { type: "string" } } } },
		{ apiName: "orgs", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, country: { displayName: "Country", dataType: { type: "string" } } } },
	];
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: types });
			if (path.endsWith("/people/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "employer", displayName: "Employer", objectTypeApiName: "orgs", foreignKeyPropertyApiName: "org" }] });
			if (path.includes("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/people")) return Response.json({ data: people, totalCount: "4" });
			if (path.includes("/objects/orgs")) return Response.json({ data: orgs, totalCount: "3" });
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		page.setDefaultTimeout(90_000);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`, { waitUntil: "domcontentloaded" });
		const link = page.locator(".gx-xp-link", { hasText: "Employer" });
		await link.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Keep objects without Employer" }).click();
		await page.getByText("Keeping objects without linked Employer").waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("4 > 2"));
		const url = new URL(page.url());
		expect(url.searchParams.get("type")).toBe("people");
		expect(decodePath(url.searchParams.get("path"))).toEqual([{ kind: "has", link: "employer", label: "Employer", to: "orgs", without: true }]);
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.getByText("Keeping objects without linked Employer").waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("4 > 2"));
		await page.getByRole("button", { name: "Clear all" }).click();
		await link.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Filter by Employer" }).click();
		const dialog = page.getByRole("dialog", { name: "Filter by Employer" });
		await dialog.getByText("North", { exact: true }).waitFor();
		await dialog.getByRole("textbox", { name: "Search Employer" }).fill("sou");
		expect(await dialog.getByText("North", { exact: true }).count()).toBe(0);
		await dialog.getByText("South", { exact: true }).click();
		await dialog.getByRole("button", { name: "Apply filter" }).click();
		await page.getByText("Keeping objects with Employer matching any of South").waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("4 > 1"));
		expect(decodePath(new URL(page.url()).searchParams.get("path"))).toEqual([{ kind: "linkedTo", link: "employer", label: "Employer", to: "orgs", keys: ["o2"], titles: ["South"] }]);
		await page.getByRole("button", { name: "Clear all" }).click();
		await link.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Filter by Employer" }).click();
		await dialog.getByLabel("Filter on").selectOption("country");
		await dialog.getByText("Spain", { exact: true }).waitFor();
		expect(await dialog.getByText("North", { exact: true }).count()).toBe(0);
		await dialog.getByText("Norway", { exact: true }).click();
		await dialog.getByLabel("Filter selected linked objects").selectOption("exclude");
		await dialog.getByRole("button", { name: "Apply filter" }).click();
		await page.getByText("Removing objects with Employer Country matching any of Norway").waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("4 > 3"));
		expect(decodePath(new URL(page.url()).searchParams.get("path"))).toEqual([{ kind: "linkedTo", link: "employer", label: "Employer", to: "orgs", keys: ["Norway"], titles: ["Norway"], exclude: true, property: "country", propertyLabel: "Country" }]);
		await page.getByRole("button", { name: "Clear all" }).click();
		await page.locator(".gx-xp-link", { hasText: "Employer" }).click();
		await page.getByText("Linked Employer", { exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("4 > 2"));
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
