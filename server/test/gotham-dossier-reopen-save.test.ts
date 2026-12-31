import { beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { cleanDossier } from "../lib/gotham-dossier";

const home = "/workspace/dossier";
const report = `${home}?dossier=report`;
const endpoint = "/gotham/api/v1/dossiers/report";
const content = (text: string) => [{ type: "p", spans: [{ text }] }];
let script: string;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	script = await build.outputs[0].text();
});

test("failed leave saves remain separately copyable without replacing fresh server content", async () => {
	let item = { id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00.000Z", content: content("Base"), objects: ["Thing/linked"] };
	let readStatus = 200;
	const patches: unknown[] = [];
	const failedReads: number[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/dossiers/other") return Response.json({ ...item, id: "other", content: content("Other report") });
			if (path === endpoint) {
				if (request.method === "PUT") {
					patches.push(await request.json());
					return new Response(null, { status: 503 });
				}
				if (readStatus !== 200) {
					failedReads.push(readStatus);
					return new Response(null, { status: readStatus });
				}
				return Response.json(item);
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const schedule = window.setTimeout.bind(window);
			window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
			Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => {
				if (!sessionStorage.getItem("allowCopy")) throw new Error("Clipboard denied");
				sessionStorage.setItem("copiedDraft", text);
			} } });
		});
		await page.goto(`http://localhost:${server.port}${report}`);
		const editor = page.getByLabel("Dossier text", { exact: true });
		const recovery = page.getByRole("region", { name: "Unsaved draft recovery" });
		const draftJson = recovery.getByLabel("Unsaved drafts JSON");
		const copy = recovery.getByRole("button", { name: "Copy draft JSON" });
		const discard = recovery.getByRole("button", { name: "Discard retained drafts" });
		const navigate = (path: string) => page.evaluate((path) => {
			history.pushState(null, "", path);
			dispatchEvent(new PopStateEvent("popstate"));
		}, path);
		const append = async (suffix: string) => {
			await editor.press("ControlOrMeta+End");
			await page.keyboard.insertText(suffix);
		};
		await append(" first draft");
		await page.getByRole("button", { name: "Linked objects 1" }).click();
		await page.getByRole("button", { name: "Unlink object", exact: true }).click();
		const firstBase = { content: item.content, objects: item.objects };
		await navigate(`${home}?dossier=other`);
		await editor.waitFor();
		expect(await editor.textContent()).toBe("Other report");
		expect(await recovery.count()).toBe(0);
		item = { ...item, title: "Fresh title", content: content("Server changed"), updatedAt: "2026-01-02T00:00:00.000Z" };
		const fresh = structuredClone(item);
		const loadError = page.getByText("Could not load dossier", { exact: true });
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		const firstPatch = { content: content("Base first draft"), objects: [] };
		readStatus = 503;
		await navigate(report);
		await loadError.waitFor({ timeout: 5_000 });
		expect(patches).toEqual([firstPatch, firstPatch]);
		expect(await editor.count()).toBe(0);
		expect(await retry.isVisible()).toBe(true);
		await recovery.waitFor({ timeout: 5_000 });
		expect(await recovery.getByRole("alert").textContent()).toContain("this tab only");
		expect(await recovery.getByRole("button", { name: /retry|restore/i }).count()).toBe(0);
		await copy.click();
		await recovery.getByText(/Could not copy/).waitFor();
		await recovery.getByText("View unsaved drafts", { exact: true }).click();
		expect(await recovery.getByLabel("Unsaved drafts text").inputValue()).toBe("Draft 1\nBase first draft");
		const firstDraft = { base: firstBase, patch: firstPatch };
		expect(JSON.parse(await draftJson.inputValue())).toEqual({ id: "report", drafts: [firstDraft] });
		await page.evaluate(() => sessionStorage.setItem("allowCopy", "yes"));
		await copy.click();
		await recovery.getByText("Draft copied.", { exact: true }).waitFor();
		expect(await page.evaluate(() => sessionStorage.getItem("copiedDraft"))).toBe(await draftJson.inputValue());
		expect(await loadError.isVisible()).toBe(true);
		expect(item).toEqual(fresh);
		expect(patches).toEqual([firstPatch, firstPatch]);
		await page.getByRole("button", { name: "All dossiers", exact: true }).click();
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		expect(await recovery.count()).toBe(0);
		await navigate(report);
		await recovery.waitFor({ timeout: 5_000 });
		expect(failedReads).toEqual([503, 503]);
		readStatus = 403;
		const denied = page.waitForResponse((response) => response.url().endsWith(endpoint) && response.status() === 403);
		await retry.click();
		await denied;
		await loadError.waitFor({ timeout: 5_000 });
		expect(await recovery.count()).toBe(0);
		readStatus = 200;
		await retry.click();
		await recovery.waitFor({ timeout: 5_000 });
		expect(await editor.textContent()).toBe("Server changed");
		expect(await page.getByText("Fresh title", { exact: true }).count()).toBeGreaterThan(0);
		expect(await page.getByText("Saved", { exact: true }).count()).toBe(0);
		await append(" second draft");
		await navigate(home);
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		await navigate(report);
		await recovery.waitFor();
		await recovery.getByText("View unsaved drafts", { exact: true }).click();
		const secondPatch = { content: content("Server changed second draft") };
		expect(JSON.parse(await draftJson.inputValue())).toEqual({ id: "report", drafts: [firstDraft, { base: { content: item.content }, patch: secondPatch }] });
		expect(patches).toEqual([firstPatch, firstPatch, secondPatch, secondPatch]);
		expect(await editor.textContent()).toBe("Server changed");
		page.once("dialog", (dialog) => void dialog.dismiss());
		await discard.click();
		expect(await recovery.isVisible()).toBe(true);
		page.once("dialog", (dialog) => void dialog.accept());
		await discard.click();
		await recovery.waitFor({ state: "detached" });
		await navigate(home);
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		await navigate(report);
		await editor.waitFor();
		expect(await recovery.count()).toBe(0);
		expect(await editor.textContent()).toBe("Server changed");
		expect(patches).toHaveLength(4);
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});

test("retained link edits use the normalized saved objects as their base", async () => {
	const linked = ["Thing/linked"];
	let item = { id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00.000Z", content: content("Base"), objects: linked };
	const patches: unknown[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === endpoint) {
				if (request.method === "PUT") {
					const patch = await request.json();
					patches.push(patch);
					if (patches.length > 1) return new Response(null, { status: 503 });
					item = { ...item, ...cleanDossier(patch), updatedAt: "2026-01-02T00:00:00.000Z" };
				}
				return Response.json(item);
			}
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "Thing", displayName: "Thing", primaryKey: "id", properties: {} }] });
			if (path.endsWith("/objects/Thing")) return Response.json({ data: [{ __apiName: "Thing", __primaryKey: "", name: "Extra object" }] });
			if (path.includes("/objects/Thing/")) return new Response(null, { status: 404 });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const schedule = window.setTimeout.bind(window);
			window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
		});
		await page.goto(`http://localhost:${server.port}${report}`);
		const editor = page.getByLabel("Dossier text", { exact: true });
		await page.getByRole("button", { name: "Linked objects 1", exact: true }).click();
		await page.getByRole("combobox", { name: "Link an object" }).fill("Extra");
		await page.getByRole("option", { name: /Extra object/ }).click({ timeout: 5_000 });
		await editor.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor({ timeout: 5_000 });
		expect(patches).toEqual([{ objects: [...linked, "Thing/"] }]);
		expect(item.objects).toEqual(linked);
		await page.getByRole("button", { name: "Unlink object", exact: true }).first().click();
		const navigate = (path: string) => page.evaluate((path) => {
			history.pushState(null, "", path);
			dispatchEvent(new PopStateEvent("popstate"));
		}, path);
		await navigate(home);
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
		await navigate(report);
		const recovery = page.getByRole("region", { name: "Unsaved draft recovery" });
		await editor.waitFor({ timeout: 5_000 });
		expect(patches).toHaveLength(3);
		await recovery.getByText("View unsaved drafts", { exact: true }).click({ timeout: 5_000 });
		const retained = JSON.parse(await recovery.getByLabel("Unsaved drafts JSON").inputValue());
		expect(retained).toEqual({ id: "report", drafts: [{ base: { content: item.content, objects: linked }, patch: patches[1] }] });
		expect(patches[2]).toEqual(patches[1]);
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});

for (const failFirst of [false, true]) {
	test(`reopening waits for the ${failFirst ? "leave retry" : "cleanup save"} before editing the same report`, async () => {
		const first = Promise.withResolvers<void>();
		const retry = Promise.withResolvers<void>();
		const stale = Promise.withResolvers<void>();
		const staleStarted = Promise.withResolvers<void>();
		let holdRead = false;
		const events: string[] = [];
		let item = { id: "report", title: "Report", updatedAt: "2026-01-01T00:00:00.000Z", content: content("Base") };
		let puts = 0;
		const server = Bun.serve({
			port: 0,
			idleTimeout: 120,
			async fetch(request) {
				const path = new URL(request.url).pathname;
				if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
				if (path === "/gotham/api/v1/dossiers/other") return Response.json({ ...item, id: "other", content: content("Other report") });
				if (path === endpoint) {
					if (request.method === "PUT") {
						const patch = await request.json();
						const write = ++puts;
						if (write === 1) {
							await first.promise;
							if (failFirst) return Response.json({ message: "Unavailable" }, { status: 503 });
						}
						if (failFirst && write === 2) await retry.promise;
						item = { ...item, ...patch, updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, write)).toISOString() };
						events.push(`commit ${write}`);
					} else {
						events.push(`get ${item.updatedAt}`);
						if (holdRead) {
							holdRead = false;
							staleStarted.resolve();
							await stale.promise;
							return Response.json({ ...item, content: content("Stale read") });
						}
					}
					return Response.json(item);
				}
				if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
				return new Response('<div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } });
			},
		});
		let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
		try {
			browser = await chromium.launch();
			const page = await browser.newPage();
			await page.addInitScript(() => {
				const schedule = window.setTimeout.bind(window);
				window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
			});
			await page.goto(`http://localhost:${server.port}${report}`);
			const editor = page.getByLabel("Dossier text", { exact: true });
			const loading = page.getByRole("status", { name: "Loading dossier", exact: true });
			const navigate = (path: string) => page.evaluate((path) => {
				history.pushState(null, "", path);
				dispatchEvent(new PopStateEvent("popstate"));
			}, path);
			const put = () => page.waitForRequest((request) => request.url().endsWith(endpoint) && request.method() === "PUT");
			const append = async (suffix: string) => {
				await editor.press("ControlOrMeta+End");
				await page.keyboard.insertText(suffix);
			};
			await append(" OLD");
			const cleanup = put();
			await navigate(home);
			await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
			await cleanup;
			const before = events.length;
			await navigate(`${home}?dossier=other`);
			await editor.waitFor();
			expect(await editor.textContent()).toBe("Other report");
			await navigate(report);
			await loading.waitFor({ timeout: 5_000 });
			expect(await editor.count()).toBe(0);
			if (failFirst) {
				const retried = put();
				first.resolve();
				await retried;
				expect(await loading.isVisible()).toBe(true);
				expect(await editor.count()).toBe(0);
			}
			expect(events.slice(before)).toEqual([]);
			first.resolve();
			retry.resolve();
			await editor.waitFor();
			expect(await editor.textContent()).toBe("Base OLD");
			expect(events.slice(before, before + 2)).toEqual([`commit ${failFirst ? 2 : 1}`, `get ${item.updatedAt}`]);
			await append(" NEW");
			await editor.press("ControlOrMeta+s");
			await page.getByText("Saved", { exact: true }).waitFor();
			expect(item.content).toEqual(content("Base OLD NEW"));

			if (!failFirst) {
				await navigate(home);
				await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
				holdRead = true;
				await navigate(report);
				await staleStarted.promise;
				await page.evaluate(({ home, report }) => {
					history.pushState(null, "", home);
					dispatchEvent(new PopStateEvent("popstate"));
					history.pushState(null, "", report);
					dispatchEvent(new PopStateEvent("popstate"));
				}, { home, report });
				await editor.waitFor();
				expect(await editor.textContent()).toBe("Base OLD NEW");
				const response = page.waitForResponse((response) => response.request().method() === "GET" && response.url().endsWith(endpoint));
				stale.resolve();
				await (await response).finished();
				await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				expect(await editor.textContent()).toBe("Base OLD NEW");
			}
		} finally {
			first.resolve();
			retry.resolve();
			stale.resolve();
			await browser?.close();
			await server.stop(true);
		}
	});
}
