import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const origin = "http://localhost:8953";

test("ellipsized room, summary KPI and task owner labels expose native full titles", async () => {
	const bundle = await Bun.build({
		entrypoints: [new URL("web/gotham/main.tsx", root).pathname],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Gotham bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const longRoom = "Regional botanical conservatory supply coordination room";
	const longOwner = "Alexandria Montgomery-Rivera";
	const now = "2026-06-12T12:00:00Z";
	const room = {
		id: "garden",
		title: longRoom,
		createdAt: now,
		updatedAt: now,
		status: "active",
		members: ["alex"],
		objects: [],
		tasks: [
			{ id: "t1", text: "Check seeds", owner: "alex", done: false },
			{ id: "t2", text: "Label trays", owner: "", done: false },
		],
		log: [{ id: "l1", at: now, author: "alex", text: "Room opened" }],
	};
	const alex = { id: "alex", username: "alex", displayName: longOwner };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 200, height: 700 } });
		await page.route(`${origin}/**`, (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/operation") {
				return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			}
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: [room] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: alex });
			if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { alex } } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.addStyleTag({ content: `${core}\n${css}` });
		await page.addScriptTag({ content: js });
		const roomTitle = page.locator(".gx-wr-title");
		await roomTitle.waitFor();
		expect(await roomTitle.getAttribute("title")).toBe(longRoom);
		const kpiLabels = page.locator(".gx-wr-kpi-label");
		expect(await kpiLabels.count()).toBe(8);
		for (const label of ["Linked objects", "Updates today", "Contributors"]) {
			expect(await page.locator(".gx-wr-kpi-label", { hasText: label }).getAttribute("title")).toBe(label);
		}
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		const assignedBtn = page.getByRole("button", { name: `Owner ${longOwner}` });
		await assignedBtn.waitFor();
		expect(await assignedBtn.getAttribute("title")).toBe(longOwner);
		expect(await page.getByRole("button", { name: "Owner Unassigned" }).getAttribute("title")).toBe("Unassigned");
	} finally {
		await browser.close();
	}
});
