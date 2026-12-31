import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { objectRefFromDrop } from "../../web/gotham/graph-drop";

const root = new URL("../../", import.meta.url);

test("only same-origin object links from local apps can be dropped onto graph", () => {
	const origin = "http://localhost:8907";
	expect(objectRefFromDrop(`${origin}/workspace/dossier?object=City%2FC1`, origin)).toEqual({ type: "City", pk: "C1" });
	expect(objectRefFromDrop(`# copied link\r\n${origin}/workspace/browser?object=City%2Fkey%20one`, origin)).toEqual({ type: "City", pk: "key one" });
	expect(objectRefFromDrop(`${origin}/workspace/dossier?object=City%2Fpart%2Fone`, origin)).toEqual({ type: "City", pk: "part/one" });
	expect(objectRefFromDrop(`${origin}/workspace/dossier?object=City%2Fkey%3Fwith%3Dsymbols`, origin)).toEqual({ type: "City", pk: "key?with=symbols" });
	for (const url of ["https://elsewhere.example/workspace/dossier?object=City%2FC1", `${origin}/workspace/graph?object=City%2FC1`, `${origin}/workspace/dossier?object=../../foo`, `${origin}/workspace/dossier?object=City%2F`, `${origin}/workspace/dossier?object=`, `http://admin:secret@localhost:8907/workspace/dossier?object=City%2FC1`]) {
		expect(objectRefFromDrop(url, origin)).toBeUndefined();
	}
});

test("dropping a local object link adds it at the drop point without following the link", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const object = { __apiName: "City", __primaryKey: "one", __title: "Boulder" };
		let requests = 0;
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/objects/City/one")) {
				requests++;
				return route.fulfill({ json: object });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const canvas = page.locator(".gg-canvas");
		await canvas.waitFor();
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Missing canvas");
		const url = "http://localhost:8907/workspace/dossier?object=City%2Fone";
		const drop = (link: string, x = 500, y = 350) => canvas.evaluate((el, detail) => {
			const data = new DataTransfer();
			data.setData("text/uri-list", detail.link);
			const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: detail.x, clientY: detail.y };
			el.dispatchEvent(new DragEvent("dragover", at));
			const dropped = new DragEvent("drop", at);
			el.dispatchEvent(dropped);
			return dropped.defaultPrevented;
		}, { link, x: box.x + x, y: box.y + y });
		await drop(url);
		const node = page.locator('[data-node="City:one"]');
		await node.waitFor();
		expect(await node.getAttribute("aria-pressed")).toBe("true");
		const center = await node.locator(".gg-tile").evaluate((tile) => { const r = tile.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
		const resized = await canvas.boundingBox();
		if (!resized) throw new Error("Missing canvas");
		expect(center.x - (resized.x + resized.width / 2)).toBeCloseTo(500 - box.width / 2, 0);
		expect(center.y - (resized.y + resized.height / 2)).toBeCloseTo(350 - box.height / 2, 0);
		await drop(url);
		expect(await page.locator("[data-node]").count()).toBe(1);
		const count = requests;
		expect(await drop("https://elsewhere.example/workspace/dossier?object=City%2Fone")).toBe(true);
		expect(await drop("http://localhost:8907/workspace/graph?object=City%2Fone")).toBe(true);
		expect(requests).toBe(count);
		expect(new URL(page.url()).pathname).toBe("/workspace/graph");
	} finally {
		await browser.close();
	}
});
