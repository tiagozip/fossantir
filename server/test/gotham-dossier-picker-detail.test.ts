import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("insert picker keeps result and loading controls legible on the light surface", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const title = `FieldSurvey${"UnbrokenTitle".repeat(30)}End`;
	const item = { id: "reference", title, updatedAt: "2026-11-01T00:00:00Z" };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/dossiers/report") return Response.json({ id: "report", title: "Report", objects: [], content: [{ type: "p", spans: [{ text: "Report body" }] }] });
			if (["/gotham/api/v1/dossiers", "/gotham/api/v1/maps"].includes(path)) return Response.json({ data: [item] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const width of [1165, 320]) {
			await page.setViewportSize({ width, height: 701 });
			await page.goto(`${server.url}workspace/dossier?dossier=report`);
			const style = page.getByLabel("Text style", { exact: true });
			expect(await style.evaluate((select) => getComputedStyle(select).paddingLeft)).toBe("23px");
			expect(await page.locator(".gx-ds-style > svg").evaluate((icon) => getComputedStyle(icon).color)).toBe("rgb(95, 107, 124)");
			expect(await page.locator('.gx-ds-style svg[data-icon="caret-down"]').evaluate((icon) => getComputedStyle(icon).color)).toBe("rgb(95, 107, 124)");
			const insert = page.getByRole("button", { name: "Insert", exact: true });
			expect(await insert.locator("svg").evaluateAll((icons) => icons.map((icon) => icon.getAttribute("width")))).toEqual(["14", "14"]);
			await insert.click();
			const ink = (element: Element) => {
				const icon = element.querySelector("svg");
				return [getComputedStyle(element).color, icon && getComputedStyle(icon).fill];
			};
			const attachmentTabs = page.getByRole("tablist", { name: "Attachment type" });
			for (const tabName of ["Maps", "Graphs", "Slide decks"]) {
				const tab = attachmentTabs.getByRole("tab", { name: tabName, exact: true });
				const selected = tabName === "Maps";

				const color = selected ? "rgb(28, 33, 39)" : "rgb(95, 107, 124)";
				expect(await tab.evaluate(ink)).toEqual([color, color]);
				await tab.hover();
				expect(await tab.evaluate(ink)).toEqual(["rgb(28, 33, 39)", "rgb(28, 33, 39)"]);
				await page.mouse.move(width - 1, 700);
			}
			for (const name of ["Link a dossier", "Attach"]) {
				const button = page.getByRole("group", { name, exact: true }).getByRole("button", { name: title, exact: true });
				const box = await button.evaluate((element) => {
					const label = element.querySelector<HTMLElement>(".bp6-button-text");
					if (!label) throw new Error("Missing picker button label");
					const rect = element.getBoundingClientRect();
					return { client: element.clientWidth, scroll: element.scrollWidth, right: rect.right, labelRight: label.getBoundingClientRect().right, text: label.textContent, overflow: getComputedStyle(label).textOverflow };
				});
				expect(box.scroll).toBe(box.client);
				expect(box.labelRight).toBeLessThanOrEqual(box.right);
				expect(box.right).toBeLessThanOrEqual(width);
				expect(box.text).toBe(title);
				expect(box.overflow).toBe("ellipsis");
				expect(await button.evaluate(ink)).toEqual(["rgb(28, 33, 39)", "rgb(28, 33, 39)"]);
				await button.hover();
				expect(await button.evaluate(ink)).toEqual(["rgb(28, 33, 39)", "rgb(28, 33, 39)"]);
			}
			const search = page.getByRole("textbox", { name: "Search attachments" });
			await search.focus();
			await page.keyboard.press("Shift+Tab");
			const selectedTab = attachmentTabs.getByRole("tab", { name: "Maps", exact: true });
			expect(await selectedTab.getAttribute("aria-selected")).toBe("true");
			expect(await selectedTab.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).outlineColor)).toBe("rgb(45, 114, 210)");
			await search.focus();
			await page.keyboard.press("Tab");
			const result = page.getByRole("group", { name: "Attach", exact: true }).getByRole("button", { name: title, exact: true });
			expect(await result.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).outlineColor)).toBe("rgb(45, 114, 210)");
			const failure = Promise.withResolvers<void>();
			await page.route("**/gotham/api/v1/graphs", async (route) => {
				await failure.promise;
				await route.fulfill({ status: 503 });
			}, { times: 1 });
			try {
				await attachmentTabs.getByRole("tab", { name: "Graphs", exact: true }).click();
				const spinner = page.getByRole("status", { name: "Loading attachments" });
				expect(await spinner.locator(".bp6-spinner-head").evaluate((head) => getComputedStyle(head).stroke)).toBe("rgb(95, 107, 124)");
				expect(await spinner.locator(".bp6-spinner-track").evaluate((track) => getComputedStyle(track).stroke)).toBe("rgba(95, 107, 124, 0.2)");
			} finally {
				failure.resolve();
			}
			await page.getByRole("group", { name: "Attach", exact: true }).getByRole("alert").getByText("Could not load attachments.").waitFor();
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
