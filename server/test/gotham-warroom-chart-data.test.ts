import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const origin = "http://localhost:8953";

test("forced colors expose labeled chart data for multiple series", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Gotham bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const today = new Date().toISOString();
	const room = { id: "garden", title: "Garden", createdAt: today, updatedAt: today, status: "active", members: [], objects: [], tasks: [{ id: "a", text: "Water", owner: "alex", done: false }, { id: "b", text: "Plant", owner: "river", done: false }], log: [{ id: "1", at: today, author: "alex", text: "Watered" }, { id: "2", at: today, author: "river", text: "Planted" }, { id: "3", at: today, author: "river", text: "Checked" }] };
	const people = { alex: { id: "alex", username: "alex", displayName: "Alex" }, river: { id: "river", username: "river", displayName: "River" } };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1120, height: 800 }, forcedColors: "active", timezoneId: "America/Los_Angeles", locale: "en-US" });
		const localBoundary = await page.evaluate(() => {
			const date = new Date();
			date.setHours(23, 30, 0, 0);
			return { iso: date.toISOString(), label: date.toLocaleDateString("en-US", { day: "numeric", month: "short" }) };
		});
		room.log[0].at = localBoundary.iso;
		await page.route(`${origin}/**`, (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: [room] } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: people.alex });
			if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: people } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.addStyleTag({ content: `${core}\n${css}` });
		await page.addScriptTag({ content: js });
		const ownerTable = page.getByRole("table", { name: "Tasks by owner data" });
		await ownerTable.waitFor();
		await ownerTable.getByRole("row", { name: /Alex 1/ }).waitFor();
		expect(await ownerTable.getByRole("row", { name: /Alex 1/ }).count()).toBe(1);
		expect(await ownerTable.getByRole("row", { name: /River 1/ }).count()).toBe(1);
		const timeline = page.getByRole("table", { name: "Timeline data" });
		const dateLabel = await page.evaluate((iso) => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short" }), today);
		const alexRow = timeline.locator("tbody tr").filter({ has: page.getByRole("rowheader", { name: "Alex" }) }).filter({ has: page.getByRole("cell", { name: localBoundary.label, exact: true }) });
		const riverRow = timeline.locator("tbody tr").filter({ has: page.getByRole("rowheader", { name: "River" }) }).filter({ has: page.getByRole("cell", { name: dateLabel, exact: true }) });
		expect(await alexRow.locator("td").nth(1).innerText()).toBe("1");
		expect(await riverRow.locator("td").nth(1).innerText()).toBe("2");
		const todayKpi = page.locator(".gx-wr-kpi", { has: page.getByText("Updates today", { exact: true }) });
		expect(await todayKpi.locator(".gx-wr-kpi-value").evaluate((element) => element.firstChild?.textContent)).toBe("3");
		await page.setViewportSize({ width: 320, height: 800 });
		await timeline.scrollIntoViewIfNeeded();
		const geometry = await timeline.evaluate((element) => ({ right: element.getBoundingClientRect().right, containerRight: element.parentElement?.getBoundingClientRect().right ?? 0, scroll: element.scrollWidth, client: element.clientWidth }));
		expect(geometry.right).toBeLessThanOrEqual(geometry.containerRight + 1);
		expect(geometry.scroll).toBeLessThanOrEqual(geometry.client + 1);
		await page.emulateMedia({ forcedColors: "none" });
		expect(await ownerTable.isVisible()).toBe(false);
		expect(await timeline.isVisible()).toBe(false);
	} finally {
		await browser.close();
	}
});
