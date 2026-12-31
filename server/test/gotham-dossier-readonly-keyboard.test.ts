import { beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const origin = "http://dossier.test";
const home = "/workspace/dossier";
const endpoint = "/gotham/api/v1/dossiers/";
const href = "https://example.com/evidence";
const keys = ["Control+b", "Control+i", "Control+u", "Control+k", "Control+s", "Control+z", "Control+Shift+z", "Control+y"];
const textBlock = (text: string) => ({ type: "p", spans: [{ text }] });
let script: string;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	script = await build.outputs[0].text();
});

const mount = async (page: Page, readOnly: boolean) => {
	let report = {
		id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00Z", objects: ["Thing/one"],
		content: [textBlock("Editable text"), { type: "p", spans: [{ text: "Evidence", href }, { text: "Other report", href: `${origin}${home}?dossier=other` }, { object: "Thing/one", label: "Mention" }] }],
	};
	const patches: unknown[] = [];
	await page.route(`${origin}/**`, async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === home) return route.fulfill({ contentType: "text/html", body: `<div id="root"${readOnly ? ' data-public-token="public-report"' : ""}></div><script type="module" src="/app.js"></script>` });
		if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
		if (path === `${endpoint}other`) return route.fulfill({ json: { ...report, id: "other", objects: [], content: [textBlock("Other body")] } });
		if (path === `${endpoint}report`) {
			if (route.request().method() === "PUT") {
				const patch = route.request().postDataJSON();
				patches.push(patch);
				if (readOnly) return route.fulfill({ status: 403, json: { errorName: "Public:ReadOnly" } });
				report = { ...report, ...patch, updatedAt: new Date().toISOString() };
			}
			return route.fulfill({ json: report });
		}
		if (path.endsWith("/objects/Thing/one")) return route.fulfill({ json: { __apiName: "Thing", __primaryKey: "one", __title: "Mention" } });
		return route.fulfill({ json: { data: [] } });
	});
	const open = async (id: string) => {
		await page.evaluate((path) => {
			history.pushState(null, "", path);
			dispatchEvent(new PopStateEvent("popstate"));
		}, `${home}?dossier=${id}`);
	};
	await page.goto(`${origin}${home}?dossier=report`);
	const editor = page.getByLabel("Dossier text", { exact: true });
	await editor.getByText("Editable text", { exact: true }).waitFor();
	return { editor, patches, open };
};

test("public Dossier shortcuts on focused content never edit, save, or retain a draft", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const calls: string[] = [];
			Object.assign(window, { dossierExecCalls: calls });
			const exec = document.execCommand.bind(document);
			document.execCommand = (...args) => {
				calls.push(args[0]);
				return exec(...args);
			};
		});
		const { editor, patches, open } = await mount(page, true);
		const evidence = editor.getByRole("link", { name: "Evidence" });
		const mention = editor.getByRole("link", { name: "Mention" });
		const recovery = page.getByRole("region", { name: "Unsaved draft recovery" });
		const status = page.getByRole("status");
		expect(await editor.getAttribute("contenteditable")).toBe("false");
		for (const name of ["Bold", "Italic", "Underline", "Add link", "Undo", "Redo"]) {
			expect(await page.getByRole("button", { name, exact: true }).count()).toBe(0);
		}
		await evidence.focus();
		const initial = await editor.innerHTML();
		const initialStatus = await status.textContent();
		for (const target of [evidence, mention]) {
			for (const key of keys) await target.press(key);
		}
		const afterKeys = { html: await editor.innerHTML(), status: await status.textContent(), linkEditor: await page.getByRole("textbox", { name: "Link URL" }).count() };
		await open("other");
		await editor.getByText("Other body", { exact: true }).waitFor();
		await open("report");
		await evidence.waitFor();
		expect({ ...afterKeys, patches, recovery: await recovery.count() }).toEqual({ html: initial, status: initialStatus, linkEditor: 0, patches: [], recovery: 0 });
		expect(await page.evaluate(() => Reflect.get(window, "dossierExecCalls"))).toEqual([]);

		await page.context().route(href, (route) => route.fulfill({ body: "Evidence destination" }));
		const popup = page.waitForEvent("popup");
		await evidence.press("Enter");
		const destination = await popup;
		await destination.waitForURL(href);
		await destination.close();
		await mention.press("Enter");
		expect(page.url()).toBe(`${origin}${home}?dossier=report`);
	} finally {
		await browser.close();
	}
});

test("writable Dossier keeps keyboard formatting, link, save, history, and navigation", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const schedule = window.setTimeout.bind(window);
			window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
		});
		const { editor, patches } = await mount(page, false);
		expect(await editor.getAttribute("contenteditable")).toBe("true");
		for (const name of ["Bold", "Italic", "Underline", "Add link", "Undo", "Redo"]) {
			expect(await page.getByRole("button", { name, exact: true }).isVisible()).toBe(true);
		}
		await editor.focus();
		await editor.locator("p").first().evaluate((p) => getSelection()?.selectAllChildren(p));
		const selection = await page.evaluate(() => getSelection()?.toString());
		expect(selection).toBe("Editable text");
		for (const key of keys.slice(0, 3)) await page.keyboard.press(key);
		await page.keyboard.press("Control+k");
		const url = page.getByRole("textbox", { name: "Link URL" });
		await url.fill("https://example.com/edited");
		await url.press("Enter");
		const edited = editor.getByRole("link", { name: "Editable text" });
		await edited.waitFor();
		await page.keyboard.press("Control+z");
		expect(await edited.count()).toBe(0);
		await page.keyboard.press("Control+Shift+z");
		await edited.waitFor();
		expect(patches).toEqual([]);
		const saved = page.waitForResponse((response) => response.url().endsWith(`${endpoint}report`) && response.request().method() === "PUT");
		await page.keyboard.press("Control+s");
		await saved;
		expect(patches.at(-1)).toEqual(expect.objectContaining({ content: expect.arrayContaining([{ type: "p", spans: [{ text: "Editable text", bold: true, italic: true, underline: true, href: "https://example.com/edited" }] }]) }));
		await editor.getByRole("link", { name: "Other report" }).press("Enter");
		await editor.getByText("Other body", { exact: true }).waitFor();
		await page.goBack();
		await editor.getByRole("link", { name: "Mention" }).press("Space");
		expect(page.url()).toBe(`${origin}${home}?object=Thing/one`);
	} finally {
		await browser.close();
	}
});
