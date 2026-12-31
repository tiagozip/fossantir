import { beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";

const origin = "http://dossier.test";
const home = "/workspace/dossier";
let script: string;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	script = await build.outputs[0].text();
});

for (const readOnly of [false, true]) {
	test(`Dossier internal links preserve modified keyboard activation in ${readOnly ? "public" : "editable"} reports`, async () => {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			const links = [
				{ text: "Other report", href: `${origin}${home}?dossier=other` },
				{ text: "Evidence map", href: `${origin}/workspace/gaiaHomeApp?map=evidence` },
				{ text: "Evidence graph", href: `${origin}/workspace/graph?graph=evidence` },
				{ text: "Evidence deck", href: `${origin}/workspace/slidesHomeApp?deck=evidence` },
			];
			await page.route(`${origin}/**`, async (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === home) return route.fulfill({ contentType: "text/html", body: `<div id="root"${readOnly ? ' data-public-token="public-report"' : ""}></div><script type="module" src="/app.js"></script>` });
				if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
				if (path === "/gotham/api/v1/dossiers/report") return route.fulfill({ json: { id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00Z", objects: ["Thing/one"], content: [{ type: "p", spans: [...links, { object: "Thing/one", label: "Mention" }] }] } });
				if (path === "/gotham/api/v1/dossiers/other") return route.fulfill({ json: { id: "other", title: "Other report", updatedAt: "2026-01-01T00:00:00Z", objects: [], content: [{ type: "p", spans: [{ text: "Other body" }] }] } });
				if (path.endsWith("/objects/Thing/one")) return route.fulfill({ json: { __apiName: "Thing", __primaryKey: "one", __title: "Mention" } });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto(`${origin}${home}?dossier=report`);
			const editor = page.getByLabel("Dossier text", { exact: true });
			for (const label of [...links.map((link) => link.text), "Mention"]) {
				const anchor = editor.getByRole("link", { name: label, exact: true });
				await anchor.focus();
				await anchor.press("Shift+Space");
				expect(page.url()).toBe(`${origin}${home}?dossier=report`);
				for (const modifiers of [{ shiftKey: true, key: " " }, { altKey: true, key: "Enter" }, { ctrlKey: true, key: "Enter" }, { metaKey: true, key: "Enter" }]) {
					const cancelled = await anchor.evaluate((element, init) => {
						const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
						element.dispatchEvent(event);
						return event.defaultPrevented;
					}, modifiers);
					expect(cancelled).toBe(false);
					expect(page.url()).toBe(`${origin}${home}?dossier=report`);
				}
			}
			await editor.getByRole("link", { name: "Other report", exact: true }).press("Enter");
			if (readOnly) {
				expect(page.url()).toBe(`${origin}${home}?dossier=report`);
			} else {
				await editor.getByText("Other body", { exact: true }).waitFor();
				expect(page.url()).toBe(`${origin}${home}?dossier=other`);
			}
		} finally {
			await browser.close();
		}
	});
}
