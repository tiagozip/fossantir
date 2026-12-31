import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { decodeRaster, encodePng } from "../lib/raster";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
let bearer = "";

const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
	fetch(`${server.origin}${path}`, { method, headers: { cookie, origin: server.origin, "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
const action = async (name: string, parameters: unknown) => {
	const response = await call(`/api/v2/ontologies/fossantir/actions/${name}-airports/apply`, "POST", { parameters });
	expect(response.status).toBe(200);
	expect((await response.json()).validation.result).toBe("VALID");
};
const messages = async (count: number) => {
	for (let i = 0; i < 100; i++) {
		const { data } = await (await call("/gotham/api/v1/inboxmessages")).json();
		if (data.length >= count) return data;
		await Bun.sleep(50);
	}
	throw new Error(`expected ${count} inbox messages`);
};
const upload = async (setRid: string, path: string, bytes: Uint8Array, type: string) => {
	const response = await fetch(`${server.origin}/mio/api/media-set/${setRid}/items/atomic?mediaItemPath=${encodeURIComponent(path)}`, { method: "PUT", headers: { cookie, authorization: `Bearer ${bearer}`, "content-type": type }, body: bytes });
	expect(response.status).toBe(200);
	return (await response.json()).mediaItemRid as string;
};
const wide = () => {
	const width = 60;
	const height = 40;
	const rgba = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) rgba.set(x < 10 ? [0, 0, 255, 255] : x < 50 ? [255, 0, 0, 255] : [0, 255, 0, 255], (y * width + x) * 4);
	return encodePng(rgba, width, height);
};

beforeAll(async () => {
	server = await startServer(`fossantir_inbox_thumb_${Date.now()}`, { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "admin", FOSSANTIR_ADMIN_PASSWORD: "inbox-thumb-pass" });
	const auth = await login(server.origin, "admin", "inbox-thumb-pass");
	cookie = auth.cookie;
	bearer = auth.jwt;
}, 240_000);

afterAll(async () => {
	await server?.stop();
	const admin = new SQL(process.env.FOSSANTIR_PG ?? "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test");
	await admin.unsafe(`drop database if exists "${new URL(server.pg).pathname.slice(1)}" with (force)`);
	await admin.close();
});

test("object watch alerts record a thumbnail only for readable raster media and serve a cropped 32px square", async () => {
	const created = await call("/mio/api/media-set", "POST", { name: "watch photos", mediaSchema: { type: "imagery", imagery: {} }, parentRid: "ri.compass.main.folder.root", transactionPolicy: { type: "nonTransactional", nonTransactional: {} } });
	expect(created.status).toBe(200);
	const setRid = (await created.json()).mediaSetRid as string;
	const photo = await upload(setRid, "photo.png", wide(), "image/png");
	const text = await upload(setRid, "notes.txt", new TextEncoder().encode("not an image"), "text/plain");
	await action("create", { code: "THM1", city: "Plain", lat: 10, lon: 10 });
	const plain = await (await call("/gotham/api/v1/subscriptions", "POST", { alertType: "object", title: "Plain watch", objectType: "airports", primaryKey: "THM1" })).json();
	await action("modify", { objectRid: "THM1", city: "Plain harbor" });
	const [first] = await messages(1);
	expect(first.subscriptionId).toBe(plain.id);
	expect(first.thumbnail).toBeUndefined();
	expect((await call(`/gotham/api/v1/inboxmessages/${first.id}/thumbnail`)).status).toBe(404);

	await action("modify", { objectRid: "THM1", city: `mediaset:${setRid}/${text}` });
	const afterText = await messages(2);
	expect(afterText.find((m: { after: { city: string } }) => m.after.city.endsWith(text)).thumbnail).toBeUndefined();

	await action("modify", { objectRid: "THM1", city: `mediaset:${setRid}/${photo}` });
	const rows = await messages(3);
	const hit = rows.find((m: { after: { city: string } }) => m.after.city.endsWith(photo));
	expect(hit.thumbnail).toEqual({ property: "city" });
	const served = await call(`/gotham/api/v1/inboxmessages/${hit.id}/thumbnail`);
	expect(served.status).toBe(200);
	expect(served.headers.get("content-type")).toBe("image/png");
	const raster = decodeRaster(new Uint8Array(await served.arrayBuffer()));
	expect(raster?.width).toBe(32);
	expect(raster?.height).toBe(32);
	const at = (x: number, y: number) => [...(raster?.rgba.subarray((y * 32 + x) * 4, (y * 32 + x) * 4 + 3) ?? [])];
	expect(at(2, 16)).toEqual([255, 0, 0]);
	expect(at(29, 16)).toEqual([255, 0, 0]);
	expect((await call(`/gotham/api/v1/inboxmessages/${first.id}/thumbnail`, "DELETE")).status).toBe(405);
});

test("thumbnails are private to the alert owner and disappear with their media", async () => {
	const created = await call("/fossantir/api/admin/users", "POST", { username: "viewer", displayName: "Viewer", password: "viewer-password-123" });
	expect(created.status).toBe(200);
	const other = (await login(server.origin, "viewer", "viewer-password-123")).cookie;
	const [hit] = (await messages(3)).filter((m: { thumbnail?: unknown }) => m.thumbnail);
	expect((await call(`/gotham/api/v1/inboxmessages/${hit.id}/thumbnail`, "GET", undefined, { cookie: other })).status).toBe(404);
	const setRid = hit.after.city.slice("mediaset:".length).split("/")[0];
	const item = hit.after.city.split("/")[1];
	const removed = await call(`/mio/api/media-set/${setRid}/items`, "DELETE", [item], { authorization: `Bearer ${bearer}` });
	expect(removed.status).toBe(204);
	expect((await call(`/gotham/api/v1/inboxmessages/${hit.id}/thumbnail`)).status).toBe(404);
});

test("inbox rows render the served thumbnail as a 16px image and fall back to the eye icon without media", async () => {
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
	const created = await call("/mio/api/media-set", "POST", { name: "render photos", mediaSchema: { type: "imagery", imagery: {} }, parentRid: "ri.compass.main.folder.root", transactionPolicy: { type: "nonTransactional", nonTransactional: {} } });
	const setRid = (await created.json()).mediaSetRid as string;
	const photo = await upload(setRid, "render.png", wide(), "image/png");
	await action("create", { code: "THM2", city: "Render", lat: 11, lon: 11 });
	await call("/gotham/api/v1/subscriptions", "POST", { alertType: "object", title: "Render watch", objectType: "airports", primaryKey: "THM2" });
	await action("modify", { objectRid: "THM2", city: `mediaset:${setRid}/${photo}` });
	await action("create", { code: "THM3", city: "Bare", lat: 12, lon: 12 });
	await call("/gotham/api/v1/subscriptions", "POST", { alertType: "object", title: "Bare watch", objectType: "airports", primaryKey: "THM3" });
	await action("modify", { objectRid: "THM3", city: "Bare harbor" });
	const rows = (await (async () => { for (let i = 0; i < 100; i++) { const { data } = await (await call("/gotham/api/v1/inboxmessages")).json(); if (data.some((m: { from: string }) => m.from === "Bare watch") && data.some((m: { from: string }) => m.from === "Render watch")) return data; await Bun.sleep(50); } throw new Error("alerts missing"); })()) as { id: string; from: string }[];
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 } });
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/inboxApp`);
		const rendered = page.locator(".gx-ib-item").filter({ hasText: "Render watch" }).locator(".gx-ib-icon img.gx-ib-thumb");
		await rendered.waitFor();
		const expected = `/gotham/api/v1/inboxmessages/${encodeURIComponent(rows.find((m) => m.from === "Render watch")?.id ?? "")}/thumbnail`;
		expect(await rendered.getAttribute("src")).toBe(expected);
		const box = await rendered.boundingBox();
		expect(Math.round(box?.width ?? 0)).toBe(16);
		expect(Math.round(box?.height ?? 0)).toBe(16);
		expect(await rendered.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(32);
		const bare = page.locator(".gx-ib-item").filter({ hasText: "Bare watch" });
		await bare.waitFor();
		expect(await bare.locator(".gx-ib-icon img").count()).toBe(0);
		expect(await bare.locator(".gx-ib-icon svg").count()).toBe(1);
		await page.locator(".gx-ib-item").filter({ hasText: "Render watch" }).click();
		expect(await page.locator(".gx-ib-body dd .gx-ib-icon img.gx-ib-thumb").count()).toBe(1);
		const preview = page.locator(".gx-ib-watch-object .gx-ib-watch-preview");
		expect(await preview.getAttribute("src", { timeout: 5000 })).toBe(expected);
		const previewBox = await preview.boundingBox();
		expect(previewBox).toMatchObject({ width: 52, height: 64 });
		if (process.env.INBOX_PREVIEW_CAPTURE_DIR) {
			const dir = process.env.INBOX_PREVIEW_CAPTURE_DIR;
			const inbox = page.locator(".gx-ib");
			await page.evaluate(() => document.fonts.ready);
			await preview.evaluate((img: HTMLImageElement) => img.decode());
			await inbox.screenshot({ path: `${dir}/with-preview.png` });
			const style = await page.addStyleTag({ content: ".gx-ib-watch-preview { display: none; }" });
			await inbox.screenshot({ path: `${dir}/without-preview.png` });
			await style.evaluate((element) => element.remove());
		}
		await page.setViewportSize({ width: 680, height: 480 });
		const body = page.locator(".gx-ib-body");
		expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		const cardBounds = await page.locator(".gx-ib-watch-object").boundingBox();
		const compactPreview = await preview.boundingBox();
		if (!cardBounds || !compactPreview) throw new Error("Watch card and preview must be visible");
		expect(compactPreview.x).toBeGreaterThanOrEqual(cardBounds.x);
		expect(compactPreview.x + compactPreview.width).toBeLessThanOrEqual(cardBounds.x + cardBounds.width);
		await page.getByRole("tab", { name: /^History/ }).click();
		expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		await page.setViewportSize({ width: 1163, height: 647 });
		await page.route("**/thumbnail", (route) => route.fulfill({ status: 404, json: {} }));
		await page.reload();
		const fallback = page.locator(".gx-ib-item").filter({ hasText: "Render watch" });
		await fallback.waitFor();
		await fallback.locator(".gx-ib-icon svg").waitFor();
		expect(await fallback.locator(".gx-ib-icon img").count()).toBe(0);
		await fallback.click();
		await page.locator(".gx-ib-watch-object summary").waitFor();
		await preview.waitFor({ state: "detached" });
	} finally {
		await browser.close();
	}
}, 240_000);
