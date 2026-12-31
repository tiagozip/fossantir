import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const block = (text: string) => ({ type: "p", spans: [{ text }] });
const openDossier = async (page: Page) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	let report = { id: "host", title: "Report", updatedAt: "2026-01-01T00:00:00Z", content: [block("About the evidence"), block("Old footer")], objects: [] };
	let saves = 0;
	await page.route("http://dossier.test/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
		if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: await build.outputs[0].text() });
		if (path === "/gotham/api/v1/dossiers/host") {
			if (route.request().method() === "PUT") {
				saves++;
				report = { ...report, ...route.request().postDataJSON(), updatedAt: "2026-01-03T00:00:00Z" };
			}
			return route.fulfill({ json: report });
		}
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto("http://dossier.test/workspace/dossier?dossier=host", { waitUntil: "domcontentloaded" });
	const editor = page.getByLabel("Dossier text");
	await editor.getByText("About the evidence").waitFor();
	return {
		editor,
		get content() { return report.content; },
		get saves() { return saves; },
		refresh(content: ReturnType<typeof block>[]) {
			report = { ...report, updatedAt: "2026-01-02T00:00:00Z", content };
			return page.evaluate(() => window.dispatchEvent(new Event("focus")));
		},
	};
};

test("a link selection survives a remote edit while its address is being entered", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const dossier = await openDossier(page);
		const { editor } = dossier;
		await editor.focus();
		await editor.locator("p").first().evaluate((p) => {
			const text = p.firstChild;
			if (!text) throw new Error("Missing paragraph text");
			const range = document.createRange();
			range.setStart(text, 6);
			range.setEnd(text, 9);
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(range);
		});
		await page.getByRole("button", { name: "Add link" }).click();
		const url = page.getByRole("textbox", { name: "Link URL" });
		await url.waitFor();
		await dossier.refresh([block("Introduction"), block("About the evidence"), block("Remote footer")]);
		await editor.getByText("Remote footer").waitFor();
		await url.fill("https://example.com/evidence");
		await url.press("Enter");
		await page.getByText("Saved", { exact: true }).waitFor();
		expect(dossier.content).toEqual([block("Introduction"), { type: "p", spans: [{ text: "About " }, { text: "the", href: "https://example.com/evidence" }, { text: " evidence" }] }, block("Remote footer")]);
	} finally {
		await browser.close();
	}
}, 60_000);

test("Add link requires reselection when a remote edit reverses its endpoints", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const dossier = await openDossier(page);
		const { editor } = dossier;
		await editor.focus();
		await editor.evaluate((root) => {
			const [first, second] = root.querySelectorAll("p");
			if (!first.firstChild || !second.firstChild) throw new Error("Missing paragraph text");
			const range = document.createRange();
			range.setStart(first.firstChild, 6);
			range.setEnd(second.firstChild, 3);
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(range);
		});
		const addLink = page.getByRole("button", { name: "Add link" });
		const url = page.getByRole("textbox", { name: "Link URL" });
		const href = "https://example.com/evidence";
		await addLink.click();
		await url.fill(href);
		const swapped = [block("Old footer"), block("About the evidence")];
		await dossier.refresh(swapped);
		await editor.locator("p").first().getByText("Old footer").waitFor();
		expect(await url.inputValue()).toBe(href);
		await url.press("Enter");
		expect(await editor.locator("p").allTextContents()).toEqual(["Old footer", "About the evidence"]);
		expect(await editor.locator("a").count()).toBe(0);
		expect(await page.getByRole("status").textContent()).toContain("Reselect the text");
		expect(await addLink.getAttribute("aria-expanded")).toBe("false");
		expect(await addLink.evaluate((button) => button === document.activeElement)).toBe(true);
		expect(dossier.saves).toBe(0);

		await editor.getByText("About the evidence").dblclick();
		expect(await page.evaluate(() => getSelection()?.toString())).not.toBe("");
		await addLink.click();
		await url.fill(href);
		await url.press("Enter");
		await page.getByText("Saved", { exact: true }).waitFor();
		expect(await editor.locator("a").getAttribute("href")).toBe(href);
		expect(dossier.saves).toBe(1);
	} finally {
		await browser.close();
	}
}, 60_000);
