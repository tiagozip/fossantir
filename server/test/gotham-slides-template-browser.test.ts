import { expect, test } from "bun:test";
import { chromium } from "playwright";

import { capToken } from "../../scripts/cap-token.cjs";

const origin = process.env.FOSSANTIR_SLIDES_ORIGIN;

test.skipIf(!origin)("persisted PostgreSQL deck round-trips conditional template definition, values and PPTX export", async () => {
	const browser = await chromium.launch({ headless: true });
	const page = await browser.newPage({ viewport: { width: 1157, height: 708 } });
	let id = "";
	try {
		const login = await page.request.post(`${origin}/login/password`, { headers: { origin: origin ?? "" }, data: { capToken: await capToken(origin ?? ""), username: process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin", password: process.env.FOSSANTIR_ADMIN_PASSWORD } });
		expect(login.ok()).toBe(true);
		const created = await page.request.post(`${origin}/gotham/api/v1/decks`, { headers: { origin: origin ?? "" }, data: { title: "Harbor community briefing", slides: [{ id: "s1", kind: "text", title: "Facility readiness", body: "Weekly status" }, { id: "s2", kind: "text", title: "Shuttle operations", body: "" }] } });
		expect(created.ok()).toBe(true);
		id = (await created.json()).id;
		await page.goto(`${origin}/workspace/slidesHomeApp?deck=${encodeURIComponent(id)}`);
		await page.locator("#gx-sl-f-title").waitFor();
		await page.getByText("Use a template").click();
		await page.getByRole("button", { name: "Use community briefing" }).click();
		await page.getByLabel(/Summary/).fill("Main reading room open 09:00–18:00");
		await page.getByRole("checkbox", { name: "Include follow-up actions" }).click();
		await page.getByLabel(/Coordinator/).fill("Operations desk");
		await page.getByLabel("Priority").selectOption("Urgent");
		await page.getByLabel(/Urgent action details/).fill("Post temporary ramp notice");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		const stored = await (await page.request.get(`${origin}/gotham/api/v1/decks/${encodeURIComponent(id)}`)).json();
		expect(stored.slides[0].template.definition.id).toBe("civilian-briefing");
		expect(stored.slides[0].template.values.notes).toBe("Post temporary ramp notice");
		await page.reload();
		await page.getByLabel(/Urgent action details/).waitFor();
		expect(await page.getByLabel(/Urgent action details/).inputValue()).toBe("Post temporary ramp notice");
		const pptx = await page.request.get(`${origin}/gotham/api/v1/decks/${encodeURIComponent(id)}/export/pptx`);
		expect(pptx.ok()).toBe(true);
	} finally {
		if (id) await page.request.delete(`${origin}/gotham/api/v1/decks/${encodeURIComponent(id)}`, { headers: { origin: origin ?? "" } }).catch(() => undefined);
		await browser.close();
	}
});

test("Slides applies a reusable conditional template, preserves hidden answers and reuses the schema", async () => {
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/slides.css", "web/gotham/slides-conditional.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const deck = {
		id: "deck-template",
		title: "Community briefing",
		slides: [
			{ id: "s1", kind: "text", title: "Library reopening", body: "General update", template: { related: { maps: [{ rid: "map-lib", type: "gaia-map", name: "Library map" }] } } },
			{ id: "s2", kind: "text", title: "Transit schedule", body: "" },
		],
		updatedAt: "2026-01-01T00:00:00Z",
	};
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/compass/api/search") return Response.json([]);
		if (path === "/gotham/api/v1/decks/deck-template") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			return Response.json(deck);
		}
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-template`);
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator(".gx-sl-done").textContent()).toBe("1/2 completed");
		await page.getByText("Use a template").click();
		await page.getByRole("button", { name: "Use community briefing" }).click();
		expect(await page.getByLabel("Template JSON").inputValue()).toContain('"name": "Community briefing"');
		expect(await page.locator(".gx-sl-done").textContent()).toBe("0/2 completed");
		const nestedGeometry = await page.locator(".gx-sl-section").first().evaluate((row) => {
			const rowRect = row.getBoundingClientRect();
			const name = row.querySelector(".gx-sl-section-name")?.getBoundingClientRect();
			const outline = row.querySelector(".gx-sl-conditional-outline")?.getBoundingClientRect();
			return { nameWidth: name?.width ?? 0, below: Boolean(name && outline && outline.top >= name.bottom - 1), insideRow: Boolean(outline && outline.left >= rowRect.left && outline.right <= rowRect.right + 1) };
		});
		expect(nestedGeometry.nameWidth).toBeGreaterThan(60);
		expect(nestedGeometry.below).toBe(true);
		expect(nestedGeometry.insideRow).toBe(true);
		expect(await page.getByLabel(/Coordinator/).count()).toBe(0);
		await page.getByLabel(/Summary/).fill("Weekday and weekend hours");
		expect(await page.locator(".gx-sl-done").textContent()).toBe("1/2 completed");
		await page.getByLabel("Reuse saved template").selectOption("");
		expect(await page.getByLabel(/Summary/).inputValue()).toBe("Weekday and weekend hours");
		await page.getByRole("checkbox", { name: "Include follow-up actions" }).click();
		expect(await page.locator(".gx-sl-done").textContent()).toBe("0/2 completed");
		expect(await page.locator(".gx-sl-conditional-outline").first().innerText()).toContain("Follow-up");
		const includeActions = page.getByRole("checkbox", { name: "Include follow-up actions" });
		await page.keyboard.press("Tab");
		await includeActions.focus();
		expect(await includeActions.evaluate((node) => {
			const style = getComputedStyle(node);
			return { color: style.outlineColor, width: style.outlineWidth, offset: style.outlineOffset };
		})).toEqual({ color: "rgb(45, 114, 210)", width: "2px", offset: "1px" });
		await page.getByLabel(/Coordinator/).fill("Facilities");
		expect(await page.locator(".gx-sl-done").textContent()).toBe("1/2 completed");
		expect(await page.getByLabel(/Urgent action details/).count()).toBe(0);
		await page.getByLabel("Priority").selectOption("Urgent");
		expect(await page.getByLabel("Priority").evaluate((node) => ({ color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }))).toEqual({ color: "rgb(28, 33, 39)", background: "rgb(255, 255, 255)" });
		await page.keyboard.press("Tab");
		await page.getByLabel("Priority").focus();
		expect(await page.getByLabel("Priority").evaluate((node) => {
			const style = getComputedStyle(node);
			return { focused: node === document.activeElement, color: style.outlineColor, width: style.outlineWidth, offset: style.outlineOffset };
		})).toEqual({ focused: true, color: "rgb(45, 114, 210)", width: "2px", offset: "1px" });
		await page.emulateMedia({ forcedColors: "active" });
		expect(await page.getByLabel("Priority").evaluate((node) => {
			const style = getComputedStyle(node);
			return { border: style.borderTopWidth, visible: style.borderTopColor !== style.backgroundColor };
		})).toEqual({ border: "1px", visible: true });
		await page.emulateMedia({ forcedColors: "none" });
		expect(await page.locator(".gx-sl-done").textContent()).toBe("0/2 completed");
		await page.getByLabel(/Urgent action details/).fill("Check ramp signage");
		expect(await page.locator(".gx-sl-done").textContent()).toBe("1/2 completed");
		expect(await page.locator(".gx-sl-conditional-preview").first().innerText()).toContain("Check ramp signage");
		await page.getByRole("checkbox", { name: "Include follow-up actions" }).click();
		expect(await page.locator(".gx-sl-conditional-preview").first().innerText()).not.toContain("Check ramp signage");
		await page.getByRole("checkbox", { name: "Include follow-up actions" }).click();
		expect(await page.getByLabel(/Urgent action details/).inputValue()).toBe("Check ramp signage");
		expect(await page.getByRole("link", { name: "Library map" }).count()).toBe(1);
		await page.locator(".gx-sl-section").nth(1).click();
		await page.getByText("Use a template").click();
		await page.getByLabel("Reuse saved template").selectOption("0");
		await page.getByLabel(/Summary/).fill("Bus line 4 every 15 minutes");
		expect(await page.locator(".gx-sl-done").textContent()).toBe("2/2 completed");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		await page.reload();
		await page.getByLabel(/Urgent action details/).waitFor();
		expect(await page.getByLabel(/Urgent action details/).inputValue()).toBe("Check ramp signage");
		await page.setViewportSize({ width: 200, height: 480 });
		expect(await page.locator(".gx-sl-conditional-editor fieldset").first().evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
		await page.setViewportSize({ width: 1157, height: 676 });
		const summary = page.locator(".gx-sl-conditional-editor summary");
		const details = page.locator(".gx-sl-conditional-editor details");
		await summary.click();
		expect(await details.evaluate((node) => (node as HTMLDetailsElement).open)).toBe(true);
		const templateJson = page.getByLabel("Template JSON");
		const longSection = "UnbrokenSectionLabel".repeat(6);
		const longField = "UnbrokenFieldLabel".repeat(6);
		const definition = JSON.parse(await templateJson.inputValue());
		definition.name = "UnbrokenTemplateName".repeat(6);
		definition.sections[0].label = longSection;
		definition.sections[0].fields[0].label = longField;
		await templateJson.fill(JSON.stringify(definition));
		await page.getByRole("button", { name: "Apply template definition" }).click();
		const previewHeading = page.locator(".gx-sl-stage .gx-sl-conditional-preview h3").filter({ hasText: longSection });
		await previewHeading.waitFor();
		expect(await previewHeading.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
		expect(await page.locator(".gx-sl-form").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
		for (const width of [320, 200]) {
			await page.setViewportSize({ width, height: 676 });
			expect(await previewHeading.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
			expect(await page.locator(".gx-sl-form").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
		}
		await page.setViewportSize({ width: 1157, height: 676 });
		await page.getByRole("button", { name: "Remove template" }).press("Enter");
		expect(await summary.evaluate((node) => {
			const style = getComputedStyle(node);
			return { focused: node === document.activeElement, color: style.outlineColor, width: style.outlineWidth, offset: style.outlineOffset };
		})).toEqual({ focused: true, color: "rgb(45, 114, 210)", width: "2px", offset: "1px" });
		expect(await details.evaluate((node) => (node as HTMLDetailsElement).open)).toBe(true);
		expect(await page.getByLabel(/Urgent action details/).count()).toBe(0);
		expect(await page.getByRole("link", { name: "Library map" }).count()).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
