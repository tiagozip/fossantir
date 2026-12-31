import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const withReview = async (check: (page: Page) => Promise<void>, reviewed = false) => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-state.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objects/airports")) return Response.json({ data: Array.from({ length: 24 }, (_, i) => ({ __apiName: "airports", __primaryKey: String(i), __title: `Airport ${i}`, lat: 40, lon: -74 })) });
		if (reviewed && path.endsWith("/detections/reviewed") && request.method === "GET") {
			const images = Object.fromEntries(["airports/0", "airports/1"].map((id) => [id, Array.from({ length: 8 }, (_, i) => ({ id: `${id}#${i}`, label: "Vehicle", status: "accepted" }))]));
			return Response.json({ id: "reviewed", title: "Detection review", images });
		}
		if (path.includes("/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><button id="shell-control" type="button" style="position:absolute;top:0;right:0;z-index:10">Workspace shell</button><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick${reviewed ? "?review=reviewed" : ""}`);
		await page.locator(".gx-mv-thumb").nth(23).waitFor({ state: "attached" });
		await check(page);
	} finally {
		await browser.close();
		server.stop(true);
	}
};

test("image and detection navigation reveal selections and preserve focus at the boundary", () => withReview(async (page) => {
		const visible = (pane: string, child: string) => page.evaluate(({ pane, child }) => {
			const parent = document.querySelector(pane);
			const selected = document.querySelector(child);
			if (!parent || !selected) throw new Error("Missing selected item or scroll pane");
			const p = parent.getBoundingClientRect();
			const c = selected.getBoundingClientRect();
			return c.left >= p.left - 1 && c.right <= p.right + 1 && c.top >= p.top - 1 && c.bottom <= p.bottom + 1;
		}, { pane, child });
		await page.getByRole("button", { name: "Last image", exact: true }).click();
		expect(await visible(".gx-mv-strip", ".gx-mv-thumb.gx-on")).toBe(true);
		await page.keyboard.press("p");
		expect(await visible(".gx-mv-strip", ".gx-mv-thumb.gx-on")).toBe(true);
		await page.getByRole("button", { name: "First image", exact: true }).click();
		expect(await visible(".gx-mv-strip", ".gx-mv-thumb.gx-on")).toBe(true);
		const count = await page.locator(".gx-mv-card-head").count();
		for (let i = 1; i < count; i++) await page.keyboard.press("j");
		expect(await visible(".gx-mv-cards", ".gx-mv-card.gx-on .gx-mv-card-head")).toBe(true);
		for (let i = 1; i < count; i++) await page.keyboard.press("k");
		expect(await visible(".gx-mv-cards", ".gx-mv-card.gx-on .gx-mv-card-head")).toBe(true);

		for (const boundary of [{ button: "First image", keys: ["p", "ArrowLeft"] }, { button: "Last image", keys: ["n", "ArrowRight"] }]) {
			const boundaryButton = page.getByRole("button", { name: boundary.button, exact: true });
			if (await boundaryButton.isEnabled()) await boundaryButton.click();
			await page.locator(".gx-mv-card-head").nth(1).click();
			const selected = await page.locator(".gx-mv-card-head").nth(1).textContent();
			const imageName = await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label");
			for (const key of boundary.keys) {
				await page.keyboard.press(key);
				expect(await page.locator(".gx-mv-card.gx-on .gx-mv-card-head").textContent()).toBe(selected);
				expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe(imageName);
				expect(await page.locator(".gx-mv-card-head").nth(1).evaluate((node) => node === document.activeElement)).toBe(true);
			}
		}
}), 60000);

test("image shortcuts move focus with a focused thumbnail", () => withReview(async (page) => {
	const first = page.locator(".gx-mv-thumb").first();
	await first.focus();
	await page.keyboard.press("ArrowRight");
	const selected = page.locator(".gx-mv-thumb.gx-on");
	expect(await selected.getAttribute("aria-label")).toBe("Airport 1");
	expect(await selected.evaluate((node) => node === document.activeElement)).toBe(true);
	await page.keyboard.press("p");
	expect(await first.getAttribute("aria-pressed")).toBe("true");
	expect(await first.evaluate((node) => node === document.activeElement)).toBe(true);
}), 60000);

test("unchanged reset and classification actions do not create a review", () => withReview(async (page) => {
	let creates = 0;
	await page.route("**/gotham/api/v1/detections", async (route) => {
		if (route.request().method() === "POST") {
			creates++;
			return route.fulfill({ json: { id: "review-1", title: "Detection review", updatedAt: new Date().toISOString() } });
		}
		return route.continue();
	});
	await page.locator(".gx-mv-card-head").first().focus();
	await page.keyboard.press("u");
	await page.waitForTimeout(200);
	expect(creates).toBe(0);
	expect(new URL(page.url()).searchParams.has("review")).toBe(false);
	const label = (await page.locator(".gx-mv-card.gx-on .gx-mv-card-title").textContent())?.trim().replace(" detection", "");
	const key = ["Vehicle", "Building", "Vessel", "Aircraft"].indexOf(label ?? "") + 1;
	expect(key).toBeGreaterThan(0);
	await page.getByRole("button", { name: label, exact: true }).click();
	const choice = page.getByRole("menuitem", { name: label });
	await choice.click({ timeout: 5000 });
	await choice.waitFor({ state: "hidden" });
	expect(creates).toBe(0);
	expect(new URL(page.url()).searchParams.has("review")).toBe(false);
	await page.locator(".gx-mv-card-head").first().focus();
	await page.keyboard.press(String(key));
	await page.waitForTimeout(200);
	expect(creates).toBe(0);
	expect(new URL(page.url()).searchParams.has("review")).toBe(false);
	await page.keyboard.press("a");
	await page.waitForFunction(() => location.search.includes("review="));
	expect(creates).toBe(1);
}), 60000);

test("confirming from a focused card advances focus with its selection", () => withReview(async (page) => {
	const first = page.locator(".gx-mv-card-head").first();
	await first.focus();
	await page.keyboard.press("a");
	const selected = page.locator(".gx-mv-card.gx-on .gx-mv-card-head");
	expect(await selected.textContent()).not.toBe(await first.textContent());
	expect(await selected.evaluate((node) => node === document.activeElement)).toBe(true);
	await page.locator(".gx-mv-box[aria-pressed=true]").focus();
	await page.keyboard.press("r");
	const selectedBox = page.locator(".gx-mv-box[aria-pressed=true]");
	expect(await selectedBox.evaluate((node) => node === document.activeElement)).toBe(true);
	expect(await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent()).toBe("3");
}), 60000);

test("review shortcuts do not act while a shell control has focus", () => withReview(async (page) => {
		await page.locator("#shell-control").focus();
		await page.keyboard.press("r");
		expect(await page.locator(".gx-mv-card-rejected").count()).toBe(0);
		await page.keyboard.press("ArrowRight");
		expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe("Airport 0");
		await page.locator(".gx-mv-card-head").first().focus();
		await page.keyboard.press("r");
		expect(await page.locator(".gx-mv-card-rejected").count()).toBe(1);
}), 60000);

test("review shortcuts ignore composing and repeated edits", () => withReview(async (page) => {
		const firstCard = page.locator(".gx-mv-card-head").first();
		await firstCard.focus();
		for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
			await firstCard.dispatchEvent("keydown", { key: "r", ...ime });
			expect(await page.locator(".gx-mv-card-rejected").count()).toBe(0);
			await firstCard.dispatchEvent("keydown", { key: "ArrowRight", ...ime });
			expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe("Airport 0");
		}
		await page.keyboard.down("r");
		await page.locator(".gx-mv-card-rejected").first().waitFor();
		await page.keyboard.down("r");
		await page.keyboard.down("r");
		await page.keyboard.up("r");
		expect(await page.locator(".gx-mv-card-rejected").count()).toBe(1);

}), 60000);

test("dragging confidence filters detections without changing the active image", () => withReview(async (page) => {
		const count = await page.locator(".gx-mv-card-head").count();
		const handle = page.getByRole("slider", { name: "Min confidence" });
		const track = await page.locator(".gx-mv-slider .bp6-slider-track").boundingBox();
		const knob = await handle.boundingBox();
		if (!track || !knob) throw new Error("Missing confidence slider");
		const x = knob.x + knob.width / 2;
		const y = knob.y + knob.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(track.x + track.width + 8, y, { steps: 6 });
		await page.mouse.up();
		await page.getByText("No detections match the filters.").waitFor();
		expect(await handle.getAttribute("aria-valuenow")).toBe("1");
		expect(await page.locator(".gx-mv-box").count()).toBe(0);
		expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe("Airport 0");
		await page.getByRole("button", { name: "Clear detection filters" }).click();
		expect(await handle.getAttribute("aria-valuenow")).toBe("0");
		expect(await page.locator(".gx-mv-box").count()).toBeGreaterThanOrEqual(count);

}), 60000);

test("resetting a reviewed image or relabeling into a hidden class selects the first detection on the replacement image", () => withReview(async (page) => {
	await page.locator(".gx-mv-card-accepted").first().waitFor();
	await page.getByRole("button", { name: "All images", exact: true }).click();
	await page.getByRole("menuitem", { name: "Reviewed", exact: true }).click();
	await page.keyboard.press("j");
	expect(await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent()).toBe("2");
	await page.getByRole("button", { name: "Reset", exact: true }).press("Enter");
	expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe("Airport 1");
	expect(await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent()).toBe("1");
	expect(await page.locator(".gx-mv-card-head").first().evaluate((node) => node === document.activeElement)).toBe(true);

	await page.getByRole("button", { name: "Reviewed", exact: true }).click();
	await page.getByRole("menuitem", { name: "Unreviewed", exact: true }).click();
	await page.locator(".bp6-popover").waitFor({ state: "hidden" });
	expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe("Airport 0");
	await page.locator(".gx-mv-legend-row", { hasText: "Vessel" }).locator("input[type='checkbox']").uncheck({ force: true });
	await page.locator(".gx-mv-card-head").nth(1).focus();
	await page.locator(".gx-mv-card-head").nth(1).click();
	expect(await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent()).toBe("2");
	await page.keyboard.press("3");
	expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe("Airport 2");
	expect(await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent()).toBe("1");
}, true), 60000);

test("bulk review selects the first detection on the next unreviewed image", () => withReview(async (page) => {
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unreviewed", exact: true }).click();
		for (const action of ["Confirm all shown", "Dismiss all shown"]) {
			const thumbnails = page.locator(".gx-mv-thumb");
			const nextImage = await thumbnails.nth(1).getAttribute("aria-label");
			await page.locator(".gx-mv-card-head").nth(2).click();
			await page.getByRole("button", { name: "Actions", exact: true }).click();
			await page.getByRole("menuitem", { name: action, exact: true }).click();
			expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).toBe(nextImage);
			expect(await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent()).toBe("1");
		}
}), 60000);
