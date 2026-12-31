import { beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";

const workspace = "/workspace/dossier";
const report = `${workspace}?dossier=report`;
const endpoint = "/gotham/api/v1/dossiers/report";
const item = { id: "report", title: "Report", content: [{ type: "p", spans: [{ text: "Saved text" }] }], objects: ["Thing/first", "Thing/second"] };
let script: string;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	script = await build.outputs[0].text();
});

for (const scenario of ["editor", "load error", "object preview", "outside focus"] as const) {
	test(`Dossier draft recovery: ${scenario}`, async () => {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			page.setDefaultTimeout(15_000);
			const patches: unknown[] = [];
			let failLoad = false;
			await page.addInitScript(() => {
				const schedule = window.setTimeout.bind(window);
				window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
			});
			await page.route("http://dossier.test/**", async (route) => {
				const request = route.request();
				const path = new URL(request.url()).pathname;
				if (path === workspace) return route.fulfill({ contentType: "text/html", body: '<button id="outside">Outside Dossier</button><div id="root"></div><script type="module" src="/app.js"></script>' });
				if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
				if (path === endpoint) {
					if (request.method() === "PUT") {
						patches.push(request.postDataJSON());
						return route.fulfill({ status: 503, json: {} });
					}
					return failLoad ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: item });
				}
				if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Thing", displayName: "Thing", primaryKey: "id", properties: {} }] } });
				if (path.endsWith("/objects/Thing")) return route.fulfill({ json: { data: [{ __apiName: "Thing", __primaryKey: "new", name: "New object" }] } });
				return route.fulfill({ json: { data: [] } });
			});
			const navigate = (path: string) => page.evaluate((path) => {
				history.pushState(null, "", path);
				dispatchEvent(new PopStateEvent("popstate"));
			}, path);
			await page.goto(`http://dossier.test${report}`, { waitUntil: "domcontentloaded" });
			await page.getByRole("button", { name: "Linked objects 2", exact: true }).click();
			await page.getByRole("combobox", { name: "Link an object" }).fill("New");
			await page.getByRole("option", { name: /New object/ }).click();
			await navigate(workspace);
			await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
			failLoad = scenario === "load error";
			await navigate(report);
			const recovery = page.getByRole("region", { name: "Unsaved draft recovery" });
			const destination = failLoad ? page.getByRole("button", { name: "Retry", exact: true }) : page.getByLabel("Dossier text", { exact: true });
			await destination.waitFor();
			await recovery.getByText("View unsaved drafts", { exact: true }).click();
			const json = recovery.getByLabel("Unsaved drafts JSON");
			const retained = await json.inputValue();
			const patch = { objects: [...item.objects, "Thing/new"] };
			expect(patches).toEqual([patch, patch]);
			expect(JSON.parse(retained)).toEqual({ id: "report", drafts: [{ base: { objects: item.objects }, patch }] });
			if (scenario === "object preview") {
				expect(await recovery.getByLabel("Unsaved drafts text").inputValue()).toContain("Thing/new");
				return;
			}
			const discard = recovery.getByRole("button", { name: "Discard retained drafts" });
			const focused = (locator: typeof discard) => locator.evaluate((node) => node === document.activeElement);
			await discard.focus();
			page.once("dialog", (dialog) => dialog.dismiss());
			await page.keyboard.press("Enter");
			expect(await focused(discard)).toBe(true);
			expect(await json.inputValue()).toBe(retained);
			const outside = page.getByRole("button", { name: "Outside Dossier" });
			page.once("dialog", (dialog) => dialog.accept());
			if (scenario === "outside focus") {
				await outside.focus();
				await discard.evaluate((button: HTMLButtonElement) => button.click());
			} else await page.keyboard.press("Enter");
			await recovery.waitFor({ state: "detached" });
			expect(await focused(scenario === "outside focus" ? outside : destination)).toBe(true);
			expect(patches).toEqual([patch, patch]);
			if (!failLoad) expect(await destination.textContent()).toBe("Saved text");
		} finally {
			await browser.close();
		}
	});
}
