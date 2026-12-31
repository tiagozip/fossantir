import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const origin = "http://localhost:8932";

const forcedFrame = async (visit: (page: Page) => Promise<void>) => {
	const previous = process.env.FOSSANTIR_PRODUCT;
	process.env.FOSSANTIR_PRODUCT = "gotham";
	const { default: gotham, gothamWorkspacePage } = await import("../services/gotham").finally(() => {
		if (previous === undefined) delete process.env.FOSSANTIR_PRODUCT;
		else process.env.FOSSANTIR_PRODUCT = previous;
	});
	const { product, setProduct } = await import("../lib/product-flavor");
	if (product() !== "gotham") await setProduct("gotham");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 }, deviceScaleFactor: 1 });
		await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			const path = url.pathname;
			if (path === "/workspace/inboxApp") {
				const shell = gothamWorkspacePage(path);
				if (!shell) throw new Error("Inbox shell unavailable");
				return route.fulfill({ contentType: "text/html", body: await shell.text() });
			}
			if (path.startsWith("/gotham/assets/")) {
				const response = await gotham.handle({ req: new Request(url), method: "GET", path, url, body: async () => undefined });
				if (!response) return route.abort();
				return route.fulfill({ contentType: response.headers.get("content-type") ?? undefined, body: Buffer.from(await response.arrayBuffer()) });
			}
			if (path.endsWith(".woff2") && path.startsWith("/assets/content-addressable-storage/frontend/")) {
				const font = Bun.file(`${import.meta.dir}/../../bundles/frontend/${path.split("/").at(-1)}`);
				if (await font.exists()) return route.fulfill({ contentType: "font/woff2", body: Buffer.from(await font.arrayBuffer()) });
			}
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", username: "reader", displayName: "Reader" } });
			if (path === "/gotham/api/settings") return route.fulfill({ json: {} });
			if (path.startsWith("/gotham/api/")) return route.fulfill({ json: { data: [] } });
			return route.abort();
		});
		await page.goto(`${origin}/workspace/inboxApp`);
		await page.locator(".gx-ib").waitFor({ timeout: 20000 });
		await visit(page);
	} finally {
		await browser.close();
	}
};

test("keeps the pane dividers and header rules visible in forced colors", async () => {
	await forcedFrame(async (page) => {
		const edge = async (selector: string, side: "Right" | "Bottom") =>
			page.locator(selector).evaluate((element, which) => {
				const style = getComputedStyle(element);
				return {
					color: style.getPropertyValue(`border-${which}-color`),
					width: style.getPropertyValue(`border-${which}-width`),
				};
			}, side.toLowerCase());
		const background = await page.locator(".gx-ib").evaluate((element) => getComputedStyle(element).backgroundColor);
		for (const [selector, side] of [
			[".gx-ib-side", "Right"],
			[".gx-ib-list", "Right"],
			[".gx-ib-side-head", "Bottom"],
			[".gx-ib-list-head", "Bottom"],
			[".gx-ib-toolbar", "Bottom"],
		] as const) {
			const rule = await edge(selector, side);
			expect(rule.width).not.toBe("0px");
			expect(rule.color).not.toBe(background);
			expect(rule.color).not.toBe("rgba(0, 0, 0, 0)");
		}
	});
});
