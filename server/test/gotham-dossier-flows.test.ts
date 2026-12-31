import { afterAll, beforeAll, expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { chromium } from "playwright";
import { cleanDossier, exportDossier } from "../lib/gotham-dossier";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_dossier_flows", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "dossier-flows-pass",
	});
	cookie = (await login(server.origin, "admin", "dossier-flows-pass")).cookie;
	const product = await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	expect(product.ok).toBe(true);
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

test("PDF export uses readable list markers rather than unsupported glyphs", () => {
	const bytes = exportDossier("Lists", [
		{ type: "ul", spans: [{ text: "Unordered item" }] },
		{ type: "ol", spans: [{ text: "First" }] },
		{ type: "ol", spans: [{ text: "Second" }] },
	], "pdf");
	const pdf = bytes.toString("latin1");
	expect(pdf).toContain("(- Unordered item)");
	expect(pdf).toContain("(1. First)");
	expect(pdf).toContain("(2. Second)");
	expect(pdf).not.toContain("(? Unordered item)");
});

test("dossier URL spans only retain absolute HTTP links", () => {
	const spans = [{ text: "Valid", href: "https://example.org/report?id=2" }, { text: "Blocked", href: "javascript:alert(1)" }, { text: "Relative", href: "/workspace/dossier" }];
	const clean = cleanDossier({ content: [{ type: "p", spans }] });
	expect(clean.content).toEqual([{ type: "p", spans: [{ text: "Valid", href: "https://example.org/report?id=2" }, { text: "Blocked" }, { text: "Relative" }] }]);
});

test("pasted report URLs remain clickable after saving and reopening", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Linked source", content: [{ type: "p", spans: [] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.click();
		await page.evaluate(() => {
			document.execCommand("insertHTML", false, '<a href="https://example.org/evidence?id=2">Source page</a> <a href="javascript:alert(1)">Unsafe</a>');
		});
		expect(await editor.locator("a").count()).toBe(1);
		expect(await editor.locator("a").getAttribute("rel")).toBe("noopener noreferrer");
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(stored.content).toEqual([{ type: "p", spans: [{ text: "Source page", href: "https://example.org/evidence?id=2" }, { text: " Unsafe" }] }]);
		await page.reload();
		await editor.waitFor();
		await page.getByRole("link", { name: "Source page" }).waitFor();
		expect(await editor.locator("a").count()).toBe(1);
		expect(await editor.locator("a").getAttribute("rel")).toBe("noopener noreferrer");
	} finally {
		await browser.close();
	}
}, 240_000);

test("Empty dossier creates a blank document without starter headings", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier`);
		await page.getByRole("button", { name: "New dossier", exact: true }).click();
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		expect((await editor.innerText()).trim()).toBe("");
		const id = new URL(page.url()).searchParams.get("dossier");
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(id ?? "")}`).then((r) => r.json());
		expect(stored.content).toEqual([{ type: "p", spans: [] }]);
	} finally {
		await browser.close();
	}
}, 240_000);

test("failed Empty dossier creation reports an error and retries without duplicates", async () => {
	const before = (await call("/gotham/api/v1/dossiers").then((r) => r.json())).data;
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier`);
		await page.route("**/gotham/api/v1/dossiers", async (route) => {
			if (route.request().method() === "POST") return route.fulfill({ status: 503, json: { message: "Unavailable" } });
			await route.continue();
		});
		await page.getByRole("button", { name: "New dossier", exact: true }).click();
		await page.getByRole("alert").getByText("Could not create dossier. Try again.").waitFor();
		expect(page.url()).toEndWith("/workspace/dossier");
		await page.unroute("**/gotham/api/v1/dossiers");
		await page.getByRole("button", { name: "New dossier", exact: true }).click();
		await page.getByLabel("Dossier text").waitFor();
		const after = (await call("/gotham/api/v1/dossiers").then((r) => r.json())).data;
		expect(after.length - before.length).toBe(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("object profile creation reports a failed request and retries linked to the object", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?object=inv_people/P1`);
		await page.getByRole("heading", { name: "Anja Vold" }).waitFor();
		await page.route("**/gotham/api/v1/dossiers", async (route) => {
			if (route.request().method() === "POST") return route.fulfill({ status: 503, json: { message: "Unavailable" } });
			await route.continue();
		});
		await page.getByRole("button", { name: "New dossier", exact: true }).first().click();
		await page.getByRole("alert").getByText("Could not create dossier. Try again.").waitFor();
		await page.unroute("**/gotham/api/v1/dossiers");
		await page.getByRole("button", { name: "New dossier", exact: true }).first().click();
		await page.getByLabel("Dossier text").waitFor();
		const id = new URL(page.url()).searchParams.get("dossier");
		const created = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(id ?? "")}`).then((r) => r.json());
		expect(created.objects).toContain("inv_people/P1");
		expect(JSON.stringify(created.content)).toContain("Anja Vold");
	} finally {
		await browser.close();
	}
}, 240_000);

test("object profile copy reports clipboard failure and clears it after retry", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("Denied")) } });
		});
		await page.goto(`${server.origin}/workspace/dossier?object=inv_people/P1`);
		await page.getByRole("heading", { name: "Anja Vold" }).waitFor();
		await page.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Copy primary key" }).click();
		await page.getByRole("alert").getByText("Could not copy. Try again.").waitFor();
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (text: string) => { sessionStorage.setItem("copied", text); return Promise.resolve(); } } });
		});
		await page.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Copy primary key" }).click();
		await page.getByRole("alert").waitFor({ state: "hidden" });
		expect(await page.evaluate(() => sessionStorage.getItem("copied"))).toBe("P1");
	} finally {
		await browser.close();
	}
}, 240_000);

test("an older clipboard rejection cannot replace a newer successful copy state", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.addInitScript(() => {
			let calls = 0;
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (text: string) => {
				calls++;
				if (calls === 1) return new Promise((_, reject) => { (window as unknown as { rejectOldCopy: () => void }).rejectOldCopy = () => reject(new Error("Denied")); });
				sessionStorage.setItem("copied", text);
				return Promise.resolve();
			} } });
		});
		await page.goto(`${server.origin}/workspace/dossier?object=inv_people/P1`);
		await page.getByRole("heading", { name: "Anja Vold" }).waitFor();
		await page.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await page.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Copy primary key" }).click();
		expect(await page.evaluate(() => sessionStorage.getItem("copied"))).toBe("P1");
		await page.evaluate(() => (window as unknown as { rejectOldCopy: () => void }).rejectOldCopy());
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByRole("alert").count()).toBe(0);
	} finally { await browser.close(); }
}, 240_000);

test("late clipboard rejection cannot show an error on another object profile", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => new Promise((_, reject) => { (window as unknown as { rejectCopy: () => void }).rejectCopy = () => reject(new Error("Denied")); }) } });
		});
		await page.goto(`${server.origin}/workspace/dossier?object=inv_people/P1`);
		await page.getByRole("heading", { name: "Anja Vold" }).waitFor();
		await page.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Copy primary key" }).click();
		await page.evaluate(() => { history.pushState(null, "", "/workspace/dossier?object=inv_people/P2"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.getByRole("heading", { name: "Tomas Reiner" }).waitFor();
		await page.evaluate(() => (window as unknown as { rejectCopy: () => void }).rejectCopy());
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByRole("alert").count()).toBe(0);
	} finally { await browser.close(); }
}, 240_000);

test("a delayed object profile cannot replace the current profile", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/P1", async (route) => { markStarted(); await release; await route.continue(); });
		await page.goto(`${server.origin}/workspace/dossier?object=inv_people/P1`);
		await started;
		const response = page.waitForResponse("**/api/v2/ontologies/fossantir/objects/inv_people/P1");
		try {
			await page.evaluate(() => { history.pushState(null, "", "/workspace/dossier?object=inv_people/P2"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.getByRole("heading", { name: "Tomas Reiner" }).waitFor();
		} finally { resolve(); }
		await (await response).finished();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByRole("heading", { name: "Tomas Reiner" }).isVisible()).toBe(true);
		expect(await page.getByRole("heading", { name: "Anja Vold" }).count()).toBe(0);
	} finally { await browser.close(); }
}, 240_000);

test("a delayed dossier open cannot replace a newer opened dossier", async () => {
	const createDoc = (title: string) => call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify({ title, content: [{ type: "p", spans: [{ text: title }] }], objects: [] }) }).then((r) => r.json());
	const a = await createDoc("Delayed document A");
	const b = await createDoc("Current document B");
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		await page.route(`**/gotham/api/v1/dossiers/${encodeURIComponent(a.id)}`, async (route) => {
			markStarted();
			await release;
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(a.id)}`);
		await started;
		const response = page.waitForResponse(`**/gotham/api/v1/dossiers/${encodeURIComponent(a.id)}`);
		try {
			await page.evaluate((id) => {
				history.pushState(null, "", `/workspace/dossier?dossier=${encodeURIComponent(id)}`);
				dispatchEvent(new PopStateEvent("popstate"));
			}, b.id);
			await page.getByLabel("Dossier text").getByText("Current document B").waitFor();
		} finally {
			resolve();
		}
		await (await response).finished();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByLabel("Dossier text").innerText()).toContain("Current document B");
		expect(new URL(page.url()).searchParams.get("dossier")).toBe(b.id);
	} finally {
		await browser.close();
	}
}, 240_000);

test("late profile creation failure cannot show an error on a newer object", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/dossiers", async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			markStarted();
			await release;
			await route.fulfill({ status: 503, json: { message: "Unavailable" } });
		});
		await page.goto(`${server.origin}/workspace/dossier?object=inv_people/P1`);
		await page.getByRole("heading", { name: "Anja Vold" }).waitFor();
		await page.getByRole("button", { name: "New dossier", exact: true }).first().click();
		await started;
		const response = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/gotham/api/v1/dossiers"));
		try {
			await page.evaluate(() => { history.pushState(null, "", "/workspace/dossier?object=inv_people/P2"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.getByRole("heading", { name: "Tomas Reiner" }).waitFor();
		} finally { resolve(); }
		await (await response).finished();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByRole("alert").count()).toBe(0);
		expect(await page.getByRole("button", { name: "New dossier", exact: true }).first().isEnabled()).toBe(true);
	} finally { await browser.close(); }
}, 240_000);

test("late profile dossier creation cannot navigate away from the newer page", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/dossiers", async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			markStarted();
			await release;
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/dossier?object=inv_people/P1`);
		await page.getByRole("heading", { name: "Anja Vold" }).waitFor();
		await page.getByRole("button", { name: "New dossier", exact: true }).first().click();
		await started;
		const completed = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/gotham/api/v1/dossiers"));
		try {
			await page.evaluate(() => { history.pushState(null, "", "/workspace/dossier"); dispatchEvent(new PopStateEvent("popstate")); });
			await page.getByRole("heading", { name: "Dossiers" }).waitFor();
		} finally { resolve(); }
		const response = await completed;
		const created = await response.json();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(page.url()).toEndWith("/workspace/dossier");
		expect(await page.getByRole("heading", { name: "Dossiers", exact: true }).isVisible()).toBe(true);
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(stored.objects).toContain("inv_people/P1");
	} finally { await browser.close(); }
}, 240_000);

test("new template can be searched by author and used to start an independent dossier", async () => {
	const before = (await call("/gotham/api/v1/dossiers").then((r) => r.json())).data;
	const prior = new Set(before.map((item: { id: string }) => item.id));
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier`);
		await page.getByRole("button", { name: "More ways to create" }).click();
		await page.getByRole("menuitem", { name: "New template" }).click();
		await page.getByLabel("Dossier text").waitFor();
		const templateId = new URL(page.url()).searchParams.get("dossier");
		const template = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(templateId ?? "")}`).then((r) => r.json());
		expect(template.template).toBe(true);
		await page.goto(`${server.origin}/workspace/dossier`);
		await page.getByRole("button", { name: "More ways to create" }).click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		await page.getByLabel("Search templates").fill("admin");
		const templateButton = page.getByRole("dialog", { name: "Choose a template" }).getByRole("button", { name: /Untitled template/ });
		await page.route("**/gotham/api/v1/dossiers", async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporarily unavailable" }) });
		});
		await templateButton.click();
		await page.getByRole("alert").waitFor();
		expect(await templateButton.isEnabled()).toBe(true);
		await page.unroute("**/gotham/api/v1/dossiers");
		const { promise: release, resolve } = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/dossiers", async (route) => {
			if (route.request().method() === "POST") await release;
			await route.continue();
		});
		try {
			await templateButton.evaluate((button) => {
				button.click();
				button.click();
			});
			await templateButton.waitFor();
			expect(await templateButton.isDisabled()).toBe(true);
		} finally {
			resolve();
		}
		await page.getByLabel("Dossier text").waitFor();
		const dossierId = new URL(page.url()).searchParams.get("dossier");
		expect(dossierId).not.toBe(templateId);
		const dossier = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(dossierId ?? "")}`).then((r) => r.json());
		expect(dossier.template).toBeUndefined();
		expect(dossier.content).toEqual(template.content);
		const dossiers = (await call("/gotham/api/v1/dossiers").then((r) => r.json())).data;
		expect(dossiers.filter((item: { id: string; title: string }) => !prior.has(item.id) && item.title.startsWith("Untitled dossier"))).toHaveLength(1);
	} finally {
		await browser.close();
	}
}, 240_000);

test("File menu exports saved dossier content as Word and PDF", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Export / check", content: [{ type: "h2", spans: [{ text: "Summary" }] }, { type: "p", spans: [{ text: "Exported words", bold: true, href: "https://example.org/evidence?id=2&view=full" }] }], objects: [] }),
	}).then((r) => r.json());
	const word = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}/export/word`);
	expect(word.status).toBe(200);
	expect(word.headers.get("content-type")).toContain("wordprocessingml");
	expect(word.headers.get("content-disposition")).toContain("Export - check.docx");
	const archive = Buffer.from(await word.arrayBuffer());
	expect(archive.subarray(0, 2).toString()).toBe("PK");
	const entries: string[] = [];
	for (let offset = 0; archive.readUInt32LE(offset) === 0x04034b50; ) {
		const size = archive.readUInt32LE(offset + 18);
		const start = offset + 30 + archive.readUInt16LE(offset + 26) + archive.readUInt16LE(offset + 28);
		entries.push(inflateRawSync(archive.subarray(start, start + size)).toString());
		offset = start + size;
	}
	expect(entries.join("")).toContain("Exported words");
	expect(entries.join("")).toContain("<w:b/>");
	expect(entries.join("")).toContain('<w:hyperlink r:id="rId2">');
	expect(entries.join("")).toContain('Target="https://example.org/evidence?id=2&amp;view=full" TargetMode="External"');
	const pdf = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}/export/pdf`);
	expect(pdf.status).toBe(200);
	expect(pdf.headers.get("content-type")).toBe("application/pdf");
	const pdfBytes = Buffer.from(await pdf.arrayBuffer());
	expect(pdfBytes.subarray(0, 5).toString()).toBe("%PDF-");
	expect(pdfBytes.toString("latin1")).toContain("/URI (https://example.org/evidence?id=2&view=full)");

	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type(" unsaved export");
		await page.getByRole("button", { name: "File", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: "Export as Word" }).isVisible()).toBe(true);
		expect(await page.getByRole("menuitem", { name: "Export as PDF" }).isVisible()).toBe(true);
		const downloadReady = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: "Export as Word" }).click();
		const download = await downloadReady;
		expect(download.suggestedFilename()).toEndWith(".docx");
		expect(await download.failure()).toBeNull();
		const exported = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(exported.content)).toContain("unsaved export");
		const anonymous = await fetch(`${server.origin}/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}/export/pdf`);
		expect(anonymous.status).toBe(401);
		await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`, { method: "DELETE" });
		const trashed = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}/export/pdf`);
		expect(trashed.status).toBe(404);
	} finally {
		await browser.close();
	}
}, 240_000);

test("export waits for save and reports a failed save without downloading", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Failed export", content: [{ type: "p", spans: [{ text: "Before" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		let downloads = 0;
		page.on("download", () => downloads++);
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type(" not saved");
		await page.route(`**/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`, async (route) => {
			if (route.request().method() === "PUT") return route.fulfill({ status: 503, json: { message: "Save failed" } });
			await route.continue();
		});
		await page.getByRole("button", { name: "File", exact: true }).click();
		await page.getByRole("menuitem", { name: "Export as PDF" }).click();
		await page.getByText("Save failed. Save your changes before exporting.", { exact: true }).waitFor();
		expect(downloads).toBe(0);
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).not.toContain("not saved");
	} finally {
		await browser.close();
	}
}, 240_000);

test("export saves edits made while the previous save is in flight", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Export while editing", content: [{ type: "p", spans: [{ text: "Start" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	const { promise: release, resolve } = Promise.withResolvers<void>();
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		let writes = 0;
		await page.route(`**/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`, async (route) => {
			if (route.request().method() === "PUT" && ++writes === 1) {
				markStarted();
				await release;
			}
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type(" first");
		await page.getByRole("button", { name: "File", exact: true }).click();
		await page.getByRole("menuitem", { name: "Export as Word" }).click();
		await started;
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type(" second");
		const downloadReady = page.waitForEvent("download", { timeout: 15_000 });
		resolve();
		const download = await downloadReady;
		expect(await download.failure()).toBeNull();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(stored.content)).toContain("Start first second");
		expect(writes).toBe(2);
	} finally {
		resolve();
		await browser.close();
	}
}, 240_000);

test("an export response cannot start a download after leaving the dossier", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Late export", content: [{ type: "p", spans: [{ text: "Text" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		let downloads = 0;
		page.on("download", () => downloads++);
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		await page.route("**/export/pdf", async (route) => {
			markStarted();
			await release;
			await route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\nlate response" });
		});
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		await page.getByLabel("Dossier text").waitFor();
		await page.getByRole("button", { name: "File", exact: true }).click();
		await page.getByRole("menuitem", { name: "Export as PDF" }).click();
		await started;
		const finished = page.waitForResponse("**/export/pdf");
		try {
			await page.evaluate(() => {
				history.pushState(null, "", "/workspace/dossier");
				dispatchEvent(new PopStateEvent("popstate"));
			});
			await page.getByRole("heading", { name: "Dossiers" }).waitFor();
		} finally {
			resolve();
		}
		await finished;
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(downloads).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("File Save and the keyboard shortcut flush pending text before the debounce", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Save command check", content: [{ type: "p", spans: [{ text: "Start" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.evaluate(() => {
			const schedule = window.setTimeout.bind(window);
			window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
		});
		await page.keyboard.type(" from menu");
		const menuSaved = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes(encodeURIComponent(created.id)));
		await page.getByRole("button", { name: "File", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).click();
		await menuSaved;
		let loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(loaded.content)).toContain("from menu");
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type(" from shortcut");
		const response = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes(encodeURIComponent(created.id)));
		await page.keyboard.press("ControlOrMeta+s");
		await response;
		loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(loaded.content)).toContain("from shortcut");
	} finally {
		await browser.close();
	}
}, 240_000);

test("keyboard formatting, undo and redo round-trip through saved blocks", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Formatting check", content: [{ type: "p", spans: [{ text: "Select this text" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await editor.click();
		await page.keyboard.press("ControlOrMeta+a");
		const composing = await editor.evaluate((el) => [
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, isComposing: true, bubbles: true, cancelable: true })),
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, keyCode: 229, bubbles: true, cancelable: true })),
		]);
		expect(composing).toEqual([true, true]);
		await page.keyboard.press("ControlOrMeta+b");
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		let loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(loaded.content[0].spans[0]).toMatchObject({ text: "Select this text", bold: true });
		await page.getByRole("button", { name: "Undo" }).click();
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(loaded.content[0].spans[0].bold).toBeUndefined();
		await page.getByRole("button", { name: "Redo" }).click();
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(loaded.content[0].spans[0].bold).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);

test("a failed older save cannot overwrite a newer successful edit on retry", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Save retry check", content: [{ type: "p", spans: [{ text: "Start" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await page.evaluate(() => {
			const schedule = window.setTimeout.bind(window);
			window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
		});
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: startedResolve } = Promise.withResolvers<void>();
		let calls = 0;
		await page.route(`**/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`, async (route) => {
			if (route.request().method() !== "PUT") return route.continue();
			calls++;
			if (calls !== 1) return route.continue();
			startedResolve();
			await release;
			await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Save failed" }) });
		});
		try {
			await editor.click();
			await page.keyboard.press("ControlOrMeta+End");
			await page.keyboard.type(" first");
			await page.keyboard.press("ControlOrMeta+s");
			await started;
			await page.keyboard.type(" second");
			await page.keyboard.press("ControlOrMeta+s");
		} finally {
			resolve();
		}
		await page.getByText("Saved", { exact: true }).waitFor();
		await page.keyboard.press("ControlOrMeta+s");
		await Bun.sleep(500);
		const loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(loaded.content)).toContain("first second");
	} finally {
		await browser.close();
	}
}, 240_000);

test("in-flight save failure on navigation still retries and preserves new text", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Leave failure check", content: [{ type: "p", spans: [{ text: "Before" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		let calls = 0;
		await page.route(`**/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`, async (route) => {
			if (route.request().method() !== "PUT") return route.continue();
			calls++;
			if (calls !== 1) return route.continue();
			await release;
			await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Save failed" }) });
		});
		try {
			await editor.click();
			await page.keyboard.press("ControlOrMeta+End");
			await page.keyboard.type(" pending");
			await page.keyboard.press("ControlOrMeta+s");
			await page.evaluate(() => {
				history.pushState(null, "", "/workspace/dossier");
				dispatchEvent(new PopStateEvent("popstate"));
			});
			await page.getByRole("heading", { name: "Dossiers" }).waitFor();
		} finally {
			resolve();
		}
		let content = "";
		for (let attempt = 0; attempt < 50; attempt++) {
			const loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
			content = JSON.stringify(loaded.content);
			if (content.includes("pending")) break;
			await Bun.sleep(100);
		}
		expect(content).toContain("pending");
	} finally {
		await browser.close();
	}
}, 240_000);

test("editing then leaving the dossier flushes unsaved text to the file", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Flow check", content: [{ type: "p", spans: [{ text: "Before" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await editor.click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type(" added");
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/dossier");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("heading", { name: "Dossiers" }).waitFor();
		let content = "";
		for (let attempt = 0; attempt < 30; attempt++) {
			const loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
			content = JSON.stringify(loaded.content);
			if (content.includes("added")) break;
			await Bun.sleep(100);
		}
		expect(content).toContain("added");
	} finally {
		await browser.close();
	}
}, 240_000);

test("dropping a linked object into the editor inserts a persisted mention", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Drop object", content: [{ type: "p", spans: [{ text: "Before " }] }], objects: ["inv_people/P1"] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		await page.getByLabel("Dossier text").waitFor();
		await page.getByRole("button", { name: "Linked objects 1" }).click();
		await page.getByRole("button", { name: /Anja Vold/ }).dragTo(page.getByLabel("Dossier text"));
		await page.locator('.gx-ds-chip[data-object="inv_people/P1"]').waitFor();
		await page.getByText("Saved", { exact: true }).waitFor();
		const loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(loaded.content)).toContain('"object":"inv_people/P1"');
		expect(loaded.objects).toContain("inv_people/P1");
	} finally {
		await browser.close();
	}
}, 240_000);

test("a delayed object drop retains its drop position after the caret moves", async () => {
	const created = await call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify({ title: "Drop location", content: [{ type: "p", spans: [{ text: "First paragraph" }] }, { type: "p", spans: [{ text: "Second paragraph" }] }], objects: [] }) }).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/P1", async (route) => { markStarted(); await release; await route.continue(); });
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await editor.evaluate((element) => {
			const rect = element.querySelector("p")!.getBoundingClientRect();
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", new URL("/workspace/dossier?object=inv_people/P1", location.origin).href);
			element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 2, clientY: rect.top + 2 }));
		});
		await started;
		try {
			await editor.evaluate((element) => {
				const caret = document.createRange();
				caret.selectNodeContents(element.querySelectorAll("p")[1]);
				caret.collapse(false);
				getSelection()?.removeAllRanges();
				getSelection()?.addRange(caret);
			});
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
		} finally { resolve(); }
		await page.locator(".gx-ds-chip").waitFor();
		expect(await editor.locator("p").first().locator(".gx-ds-chip").count()).toBe(1);
		expect(await editor.locator("p").nth(1).locator(".gx-ds-chip").count()).toBe(0);
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		expect(await editor.locator(".gx-ds-chip").count()).toBe(0);
		expect(await editor.locator("p").allTextContents()).toEqual(["First paragraph", "Second paragraph"]);
		await page.getByRole("button", { name: "Redo", exact: true }).click();
		const restored = editor.locator("p").first().getByRole("link", { name: /Anja Vold/ });
		expect(await restored.getAttribute("contenteditable")).toBe("false");
		expect(await restored.locator("svg").count()).toBe(1);
		expect(await editor.locator("p").nth(1).innerText()).toBe("Second paragraph");
		await page.keyboard.type("confirmed: ");
		await page.getByText("Saved", { exact: true }).waitFor();
		await page.reload();
		await restored.waitFor();
		expect(await restored.getAttribute("data-object")).toBe("inv_people/P1");
		expect(await editor.locator("p").first().innerText()).toMatch(/Anja Vold\s+confirmed: First paragraph/);
		expect(await editor.locator("p").nth(1).innerText()).toBe("Second paragraph");
	} finally { await browser.close(); }
}, 240_000);

test("a delayed object drop does not restore an unrelated object unlinked while waiting", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Drop and unlink", content: [{ type: "p", spans: [{ text: "Text" }] }], objects: ["inv_people/P1"] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		const { promise: started, resolve: markStarted } = Promise.withResolvers<void>();
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/P2", async (route) => { markStarted(); await release; await route.continue(); });
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		await page.getByRole("button", { name: "Linked objects 1" }).click();
		await editor.evaluate((element) => {
			const rect = element.querySelector("p")!.getBoundingClientRect();
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", new URL("/workspace/dossier?object=inv_people/P2", location.origin).href);
			element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 5, clientY: rect.top + 5 }));
		});
		await started;
		try {
			await page.getByRole("button", { name: "Unlink object" }).click();
			await page.getByRole("button", { name: "Linked objects 0" }).waitFor();
		} finally { resolve(); }
		await page.locator('.gx-ds-chip[data-object="inv_people/P2"]').waitFor();
		await page.getByText("Saved", { exact: true }).waitFor();
		const loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(loaded.objects).toEqual(["inv_people/P2"]);
	} finally { await browser.close(); }
}, 240_000);

test("failed object drop reports an error without adding a mention", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Bad drop", content: [{ type: "p", spans: [{ text: "Before" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/Missing", (route) => route.fulfill({ status: 404, json: {} }));
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		await page.getByLabel("Dossier text").waitFor();
		await page.getByLabel("Dossier text").evaluate((element) => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", new URL("/workspace/dossier?object=inv_people%2FMissing", location.origin).href);
			element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: 300, clientY: 200 }));
		});
		await page.getByText("Could not insert object. Try again.", { exact: true }).waitFor();
		expect(await page.locator(".gx-ds-chip").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);

test("one slow linked object cannot delay another mention title or trigger duplicate reads", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Linked titles", content: [{ type: "p", spans: [{ object: "inv_people/P1", label: "old one" }, { text: " " }, { object: "inv_people/P2", label: "old two" }] }], objects: ["inv_people/P1", "inv_people/P2"] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const { promise: release, resolve } = Promise.withResolvers<void>();
		let slowRequests = 0;
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/P1", async (route) => {
			slowRequests++;
			await release;
			await route.continue();
		});
		try {
			await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
			await page.locator('.gx-ds-chip[data-object="inv_people/P2"]').getByText("Tomas Reiner", { exact: true }).waitFor({ timeout: 5000 });
			await page.getByLabel("Dossier text").click();
			await page.keyboard.press("ControlOrMeta+End");
			await page.keyboard.type(" edit");
			await page.getByText("Saved", { exact: true }).waitFor();
			expect(slowRequests).toBe(1);
		} finally { resolve(); }
		await page.locator('.gx-ds-chip[data-object="inv_people/P1"]').getByText("Anja Vold", { exact: true }).waitFor();
	} finally { await browser.close(); }
}, 240_000);

test("object mention labels refresh from the linked source object", async () => {
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Dynamic mention", content: [{ type: "p", spans: [{ object: "inv_people/P-dynamic", label: "Old label" }] }], objects: [] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/P-dynamic", async (route) => {
			await route.fulfill({ json: { __apiName: "inv_people", __primaryKey: "P-dynamic", __title: "Updated source label" } });
		});
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		await page.locator(".gx-ds-chip").getByText("Updated source label", { exact: true }).waitFor();
		await page.getByLabel("Dossier text").click();
		await page.keyboard.press("ControlOrMeta+End");
		await page.keyboard.type(" noted");
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const savedDoc = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(JSON.stringify(savedDoc.content)).toContain("Updated source label");
	} finally {
		await browser.close();
	}
}, 240_000);

test("mention navigation preserves a primary key containing percent escapes", async () => {
	const pk = "P%2F1";
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Encoded mention", content: [{ type: "p", spans: [{ object: `inv_people/${pk}`, label: "Encoded person" }] }], objects: [`inv_people/${pk}`] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people/**", async (route) => {
			if (route.request().url().includes("/links/")) return route.fulfill({ json: { data: [] } });
			if (route.request().url().endsWith(encodeURIComponent(pk))) return route.fulfill({ json: { __apiName: "inv_people", __primaryKey: pk, __title: "Encoded person" } });
			return route.fulfill({ status: 404, json: {} });
		});
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		await page.getByLabel("Dossier text").waitFor();
		await page.locator(".gx-ds-chip").click();
		await page.getByRole("heading", { name: "Encoded person" }).waitFor({ timeout: 5000 });
		expect(new URL(page.url()).searchParams.get("object")).toBe(`inv_people/${pk}`);
	} finally {
		await browser.close();
	}
}, 240_000);

test("unlinking a mention removes the chip and does not restore the link on the next edit", async () => {
	const ref = "inv_people/P1";
	const created = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Mention check", content: [{ type: "p", spans: [{ object: ref, label: "Person one" }] }], objects: [ref] }),
	}).then((r) => r.json());
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/dossier?dossier=${encodeURIComponent(created.id)}`);
		await page.getByRole("button", { name: "Linked objects 1" }).click();
		await page.getByRole("button", { name: "Unlink object" }).click();
		expect(await page.locator(".gx-ds-chip").count()).toBe(0);
		await page.getByLabel("Dossier text").click();
		await page.keyboard.type(" added");
		await page.getByText("Saved", { exact: true }).waitFor();
		const loaded = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(created.id)}`).then((r) => r.json());
		expect(loaded.objects).toEqual([]);
		expect(JSON.stringify(loaded.content)).toContain("Anja Vold");
		expect(JSON.stringify(loaded.content)).not.toContain("Person one");
		expect(JSON.stringify(loaded.content)).not.toContain(`"object":"${ref}"`);
	} finally {
		await browser.close();
	}
}, 240_000);
