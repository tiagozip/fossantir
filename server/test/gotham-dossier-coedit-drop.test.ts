import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["paragraph", "empty list item"])("a delayed dossier drop in %s keeps its position after a remote refresh", async (kind) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const block = (text: string) => ({ type: "p", spans: [{ text }] });
	const list = (text: string) => ({ type: "ul", spans: text ? [{ text }] : [] });
	const content = kind === "paragraph" ? [block("First paragraph"), block("Middle paragraph")] : [list("ONE"), list(""), list("TWO")];
	let report = { id: "host", title: "Report", updatedAt: "2026-01-01T00:00:00Z", content: [...content, block("Old footer")], objects: [] };
	const target = { id: "child", title: "Evidence report", updatedAt: "2026-01-01T00:00:00Z", content: [], objects: [] };
	const gate = Promise.withResolvers<void>();
	const received = Promise.withResolvers<void>();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://dossier.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: await build.outputs[0].text() });
			if (path === "/gotham/api/v1/dossiers/child") {
				received.resolve();
				await gate.promise;
				return route.fulfill({ json: target });
			}
			if (path === "/gotham/api/v1/dossiers/host") {
				if (route.request().method() === "PUT") report = { ...report, ...route.request().postDataJSON(), updatedAt: "2026-01-03T00:00:00Z" };
				return route.fulfill({ json: report });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://dossier.test/workspace/dossier?dossier=host", { waitUntil: "domcontentloaded" });
		const editor = page.getByLabel("Dossier text");
		await editor.getByText(kind === "paragraph" ? "Middle paragraph" : "TWO").waitFor();
		const onTarget = await editor.evaluate((root, kind) => {
			const target = kind === "paragraph" ? root.children[1] : root.querySelectorAll("li")[1];
			const box = target.getBoundingClientRect();
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", "http://dossier.test/workspace/dossier?dossier=child");
			const x = box.left + 2;
			const y = box.top + box.height / 2;
			const point = document.caretRangeFromPoint(x, y);
			root.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true, clientX: x, clientY: y }));
			return !!point && (kind === "paragraph" || point.startContainer === target);
		}, kind);
		expect(onTarget).toBe(true);
		await received.promise;
		report = { ...report, updatedAt: "2026-01-02T00:00:00Z", content: [block("New introduction"), ...content, block("Remote footer")] };
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await editor.getByText("Remote footer").waitFor();
		gate.resolve();
		await editor.getByRole("link", { name: "Evidence report" }).waitFor();
		await page.getByText("Saved", { exact: true }).waitFor();
		const link = { text: "Evidence report", href: "http://dossier.test/workspace/dossier?dossier=child" };
		expect(report.content).toEqual(kind === "paragraph" ? [block("New introduction"), block("First paragraph"), { type: "p", spans: [link, { text: " Middle paragraph" }] }, block("Remote footer")] : [block("New introduction"), list("ONE"), { type: "ul", spans: [link, { text: " " }] }, list("TWO"), block("Remote footer")]);
	} finally {
		gate.resolve();
		await browser.close();
	}
}, 60_000);
