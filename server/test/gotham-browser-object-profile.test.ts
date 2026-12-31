import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const image = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><rect width='8' height='8' fill='red'/></svg>";
const person = { __apiName: "person", __primaryKey: "p1", name: "Ada Stone", role: "Analyst", active: true, born: "1990-04-02", photo: image, notes: "Prefers the north desk" };
const org = { __apiName: "org", __primaryKey: "o1", name: "North Desk" };

test("object profile shows ontology properties, links and media and keeps document tagging", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const personType = { apiName: "person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { id: { displayName: "Id", dataType: { type: "string" } }, name: { displayName: "Full name", dataType: { type: "string" } }, role: { displayName: "Job role", dataType: { type: "string" } }, active: { displayName: "Active", dataType: { type: "boolean" } }, born: { displayName: "Born", dataType: { type: "date" } }, photo: { displayName: "Portrait", dataType: { type: "string" } }, notes: { displayName: "Notes", dataType: { type: "string" } } } };
	const orgType = { apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const requests: string[] = [];
	let release: () => void = () => {};
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			requests.push(path);
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Plain note", body: "Plain document text", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [personType, orgType] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/person/outgoingLinkTypes") return Response.json({ data: [{ apiName: "employer", displayName: "Employer", objectTypeApiName: "org", cardinality: "ONE" }, { apiName: "mentors", displayName: "Mentors", objectTypeApiName: "person", cardinality: "MANY" }] });
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1/links/employer") {
				await gate;
				return Response.json({ data: [org] });
			}
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1/links/mentors") {
				const token = new URL(request.url).searchParams.get("pageToken");
				if (token === "page2") return Response.json({ data: [{ __apiName: "person", __primaryKey: "p3", name: "Mentor Two" }] });
				return Response.json({ data: [{ __apiName: "person", __primaryKey: "p2", name: "Mentor One" }], nextPageToken: "page2" });
			}
			if (path === "/api/v2/ontologies/fossantir/objectTypes/org/outgoingLinkTypes") return Response.json({ data: [{ apiName: "mentors", displayName: "Staff", objectTypeApiName: "person", cardinality: "MANY" }] });
			if (path === "/api/v2/ontologies/fossantir/objects/org/o1/links/mentors") return Response.json({ data: [person] });
			if (path === "/api/v2/ontologies/fossantir/objects/org/o1") return Response.json(org);
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1") return Response.json(person);
			if (path === "/api/v2/ontologies/fossantir/objects/person") return Response.json({ data: [person] });
			if (path.startsWith("/api/v2/ontologies/fossantir/objects/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?object=person/p1`);
		const tabs = page.locator(".gx-br-tabs [role=tab]");
		await page.locator(".gx-br-propitem").first().waitFor();
		expect(await page.locator(".gx-br-profile-links").getByLabel("Loading links").count()).toBe(1);
		expect(await page.locator(".gx-br-profile-links .gx-br-objlink").count()).toBe(0);
		expect(await page.locator(".gx-br-avatar-img").count()).toBe(1);
		release();
		await page.locator(".gx-br-profile-links .gx-br-objlink").first().waitFor();
		expect(await tabs.allTextContents()).toEqual(["Overview", "Properties", "Links2", "Media1", "Document", "Tags"]);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Ada Stone");
		expect(await page.locator(".gx-br-top-title").textContent()).toBe("Objects");
		const rows = await page.locator(".gx-br-propitem").allTextContents();
		expect(rows).toContain("Full nameAda Stone");
		expect(rows).toContain("Job roleAnalyst");
		expect(rows).toContain("ActiveYes");
		expect(rows).toContain("Notes" + "Prefers the north desk");
		expect(rows.some((row) => row.startsWith("Portrait"))).toBe(false);
		expect(await page.locator(".gx-br-profile-links .gx-br-group-head").allTextContents()).toEqual(["Employer (1)", "Mentors (1+)"]);
		expect(await page.locator(".gx-br-profile-links .gx-br-objlink").allTextContents()).toEqual(["North Desk", "Mentor One"]);
		expect(await page.locator(".gx-br-profile-links .gx-br-card-sum").textContent()).toBe("2+ objects");
		const groupHead = page.locator(".gx-br-profile-links .gx-br-group-head").first();
		await groupHead.click();
		expect(await groupHead.getAttribute("aria-expanded")).toBe("false");
		expect(await page.locator(".gx-br-profile-links .gx-br-objlink").allTextContents()).toEqual(["Mentor One"]);
		await groupHead.click();
		expect(await page.locator(".gx-br-profile-links .gx-br-objlink").count()).toBe(2);
		expect(await page.locator(".gx-br-profile-media img").count()).toBe(1);
		expect(await page.locator(".gx-br-avatar-img").count()).toBe(1);
		expect(await page.locator(".gx-br-doccard").count()).toBe(0);
		expect(await page.locator(".gx-br-colR .gx-br-profile-media").count()).toBe(1);
		await page.emulateMedia({ forcedColors: "active" });
		const edge = await page.locator(".gx-br-avatar-img").evaluate((node) => getComputedStyle(node).outlineStyle);
		expect(edge).toBe("solid");
		const thumb = await page.locator(".gx-br-media-item img").evaluate((node) => getComputedStyle(node).borderTopStyle);
		expect(thumb).toBe("solid");
		await page.emulateMedia({ forcedColors: "none" });
		expect(await page.locator(".gx-br-avatar-img").evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("none");
		expect(await page.locator(".gx-br-colL .gx-br-profile-props").count()).toBe(1);
		const box = async (selector: string) => page.locator(selector).first().boundingBox();
		const head = await box(".gx-br-objhead");
		const tabList = await box(".gx-br-tabs");
		const pane = await box(".gx-br-pane");
		expect(Math.round(head?.height ?? 0)).toBe(34);
		expect(Math.round(tabList?.height ?? 0)).toBeLessThanOrEqual(26);
		expect((pane?.y ?? 0) - ((head?.y ?? 0) + (head?.height ?? 0) + (tabList?.height ?? 0))).toBeLessThan(2);

		await page.getByRole("tab", { name: "Media" }).click();
		expect(await page.locator(".gx-br-media-item").getAttribute("title")).toBe("Portrait");
		await page.getByRole("tab", { name: "Overview" }).click();
		await page.getByRole("button", { name: "View all 2+", exact: true }).focus();
		await page.keyboard.press("Enter");
		const links = page.getByRole("tab", { name: /^Links/, selected: true });
		expect(await links.evaluate((tab) => tab === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-br-profile-links .gx-br-objlink").count()).toBe(2);
		await page.getByRole("button", { name: "Load more" }).focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-br-objlink", { hasText: "Mentor Two" }).waitFor();
		expect(await page.getByRole("button", { name: "Mentors (2)", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-br-profile-links .gx-br-group-head").allTextContents()).toEqual(["Employer (1)", "Mentors (2)"]);
		expect(await page.getByRole("button", { name: "Load more" }).count()).toBe(0);
		expect(await page.getByRole("tab", { name: /Links/ }).textContent()).toBe("Links3");
		await page.getByRole("tab", { name: "Document" }).click();
		expect(await page.locator(".gx-br-body").textContent()).toContain("Name: Ada Stone");

		await page.locator(".gx-br-profile-links").count();
		await page.getByRole("tab", { name: "Links" }).click();
		await page.locator(".gx-br-profile-links .gx-br-group-head").nth(1).click();
		expect(await page.locator(".gx-br-profile-links .gx-br-group-head").nth(1).getAttribute("aria-expanded")).toBe("false");
		const linked = page.getByRole("button", { name: "North Desk", exact: true });
		await page.evaluate(() => {
			Object.assign(window, { openedProfile: [] });
			window.open = (url, target, features) => {
				(window as Window & { openedProfile?: unknown[] }).openedProfile?.push([url, target, features]);
				return null;
			};
		});
		await linked.click({ button: "middle" });
		expect(await page.evaluate(() => (window as Window & { openedProfile?: unknown[] }).openedProfile)).toEqual([["/workspace/browser?object=org%2Fo1", "_blank", "noopener"]]);
		expect(await page.locator(".gx-br-objtitle").textContent()).toBe("Ada Stone");
		await linked.click();
		await page.waitForURL(/object=org%2Fo1/);
		await page.locator(".gx-br-objtitle", { hasText: "North Desk" }).waitFor();
		await page.locator(".gx-br-profile-links .gx-br-objlink", { hasText: "Ada Stone" }).waitFor();
		expect(await page.locator(".gx-br-tabs [role=tab]").allTextContents()).toEqual(["Overview", "Properties", "Links1", "Document", "Tags"]);
		expect(await page.locator(".gx-br-profile-links .gx-br-group-head").allTextContents()).toEqual(["Staff (1)"]);
		expect(await page.locator(".gx-br-profile-links .gx-br-group-head").getAttribute("aria-expanded")).toBe("true");

		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result", { hasText: "Plain note" }).click();
		await page.locator(".gx-br-doccard").waitFor();
		expect(await page.locator(".gx-br-top-title").textContent()).toBe("Documents");
		expect(await page.locator(".gx-br-tabs [role=tab]").allTextContents()).toEqual(["Overview", "Document", "Links", "Tags"]);
		expect(await page.locator(".gx-br-profile-props").count()).toBe(0);
		expect(requests.some((path) => path.includes("/objects/person/p1/links/employer"))).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("object profile retries a failed object load and a failed link page, and opens all properties", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const fields = Array.from({ length: 14 }, (_, index) => `field${index + 1}`);
	const properties = Object.fromEntries([["id", { displayName: "Id", dataType: { type: "string" } }], ...fields.map((field, index) => [field, { displayName: `Field ${index + 1}`, dataType: { type: "string" } }])]);
	const asset = { __apiName: "asset", __primaryKey: "a1", ...Object.fromEntries(fields.map((field, index) => [field, `value ${index + 1}`])) };
	let objectFails = 1;
	let linkFails = 1;
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "gone", title: "Orphan note", body: "Kept text", source: "asset/zz", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objects/asset/zz") return new Response("{}", { status: 404 });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "asset", displayName: "Asset", primaryKey: "id", titleProperty: "field1", properties }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/asset/outgoingLinkTypes") return Response.json({ data: [{ apiName: "parts", displayName: "Parts", objectTypeApiName: "asset", cardinality: "MANY" }] });
			if (path === "/api/v2/ontologies/fossantir/objects/asset/a1/links/parts") {
				if (linkFails > 0) {
					linkFails -= 1;
					return new Response("{}", { status: 500 });
				}
				return Response.json({ data: [{ __apiName: "asset", __primaryKey: "a2", field1: "Part one" }] });
			}
			if (path === "/api/v2/ontologies/fossantir/objects/asset/a1") {
				if (objectFails > 0) {
					objectFails -= 1;
					return new Response("{}", { status: 500 });
				}
				return Response.json(asset);
			}
			if (path.startsWith("/api/v2/ontologies/fossantir/objects/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?object=asset/a1`);
		await page.getByText("Could not open the source object").waitFor();
		await page.getByRole("button", { name: "Retry" }).click();
		await page.locator(".gx-br-propitem").first().waitFor();
		expect(await page.locator(".gx-br-profile-links").getByText("Could not load these links.").count()).toBe(1);
		await page.locator(".gx-br-profile-links").getByRole("button", { name: "Retry" }).focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-br-profile-links .gx-br-objlink", { hasText: "Part one" }).waitFor();
		expect(await page.getByRole("button", { name: "Parts (1)", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-br-profile-links").getByText("Could not load these links.").count()).toBe(0);
		expect(await page.locator(".gx-br-propitem").first().textContent()).toBe("Ida1");
		expect(await page.locator(".gx-br-propitem").count()).toBe(12);
		await page.getByRole("button", { name: "View all 15" }).first().focus();
		await page.keyboard.press("Enter");
		expect(await page.getByRole("tab", { name: "Properties", selected: true }).evaluate((tab) => tab === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-br-propitem").count()).toBe(15);
		expect(await page.getByRole("tab", { name: "Properties", selected: true }).count()).toBe(1);
		expect(await page.locator(".gx-br-propitem").last().textContent()).toBe("Field 14value 14");
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result", { hasText: "Orphan note" }).click();
		await page.locator(".gx-br-doccard").waitFor();
		expect(await page.locator(".gx-br-tabs [role=tab]").allTextContents()).toEqual(["Overview", "Document", "Links", "Tags"]);
		expect(await page.locator(".gx-br-body").textContent()).toContain("Kept text");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
