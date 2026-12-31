import { expect, test } from "bun:test";
import { chromium, type APIRequestContext } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";

const origin = process.env.FOSSANTIR_SLIDES_ORIGIN;
const slides = [
	{ id: "library", kind: "text", title: "Library opening", body: "Saturday hours" },
	{ id: "garden", kind: "text", title: "Community garden", body: "Spring planting" },
	{ id: "market", kind: "text", title: "Local market", body: "Weekend stalls" },
];
const login = async (request: APIRequestContext) => {
	const response = await request.post(`${origin}/login/password`, { headers: { origin: origin! }, data: { capToken: await capToken(origin!), username: process.env.FOSSANTIR_ADMIN_USERNAME, password: process.env.FOSSANTIR_ADMIN_PASSWORD } });
	expect(response.ok()).toBe(true);
};

test.skipIf(!origin)("deck revisions atomically reject stale edits, reorder and deletion without changing saved data", async () => {
	const browser = await chromium.launch();
	const first = await browser.newContext();
	const second = await browser.newContext();
	const headers = { origin: origin! };
	const reader = await browser.newContext();
	const username = `slides-reader-${crypto.randomUUID().slice(0, 8)}`;
	const password = "civilian-reader-pass";
	let readerId = "";
	let id = "";
	try {
		await login(first.request);
		await login(second.request);
		const created = await first.request.post(`${origin}/gotham/api/v1/decks`, { headers, data: { title: "Community plans", slides, revision: 999 } });
		const base = await created.json();
		id = base.id;
		const path = `${origin}/gotham/api/v1/decks/${id}`;
		const userPath = `${origin}/stargate/api/user-directories/ri.stargate..user-directory.fossantir/users`;
		const createdReader = await first.request.post(userPath, { headers, data: { username, password } });
		expect(createdReader.status()).toBe(200);
		readerId = (await createdReader.json()).id;
		const grant = await first.request.post(`${origin}/compass/api/roles/${id}`, { headers, data: { grantPatches: [{ operation: "ADD", role: "compass:view", principal: { type: "USER", id: readerId } }] } });
		expect(grant.status()).toBe(200);
		const readerLogin = await reader.request.post(`${origin}/login/password`, { headers, data: { capToken: await capToken(origin!), username, password } });
		expect(readerLogin.ok()).toBe(true);
		expect((await reader.request.get(path)).status()).toBe(200);
		expect((await reader.request.put(path, { headers, data: { revision: 0, slides: [] } })).status()).toBe(403);
		expect((await reader.request.delete(path, { headers })).status()).toBe(403);
		expect(base.revision).toBe(0);
		expect((await first.request.put(path, { headers, data: { slides } })).status()).toBe(428);
		const writes = await Promise.all([
			first.request.put(path, { headers, data: { revision: 0, title: "Library team", slides: slides.map((slide, i) => i === 0 ? { ...slide, body: "Open until six" } : slide) } }),
			second.request.put(path, { headers, data: { revision: 0, title: "Garden team", slides: slides.map((slide, i) => i === 1 ? { ...slide, body: "Plant tomatoes" } : slide) } }),
		]);
		expect(writes.map((response) => response.status()).sort()).toEqual([200, 409]);
		const winner = await writes.find((response) => response.status() === 200)!.json();
		expect(winner.revision).toBe(1);
		expect(await (await first.request.get(path)).json()).toEqual(winner);
		const ordered = [winner.slides[2], winner.slides[0]];
		expect((await first.request.put(path, { headers, data: { revision: 1, slides: ordered } })).status()).toBe(200);
		expect((await second.request.put(path, { headers, data: { revision: 1, slides } })).status()).toBe(409);
		const after = await (await first.request.get(path)).json();
		expect(after.slides).toEqual(ordered);
		expect(after.revision).toBe(2);
		expect(after.title).toBe(winner.title);
		expect((await fetch(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ revision: 2, slides: [] }) })).status).toBe(401);
		expect((await first.request.delete(path, { headers })).status()).toBe(204);
		expect((await second.request.put(path, { headers, data: { revision: 2, slides } })).status()).toBe(404);
		expect((await first.request.get(path)).status()).toBe(404);
	} finally {
		if (id) await first.request.delete(`${origin}/gotham/api/v1/decks/${id}`, { headers });
		if (readerId) await first.request.delete(`${origin}/stargate/api/user-directories/ri.stargate..user-directory.fossantir/users/${readerId}`, { headers });
		await browser.close();
	}
});

test.skipIf(!origin)("two editors keep different-slide edits and explicitly recover the losing draft without overwriting the winner", async () => {
	const browser = await chromium.launch();
	const first = await browser.newContext();
	const second = await browser.newContext();
	const a = await first.newPage();
	const b = await second.newPage();
	const headers = { origin: origin! };
	const ids: string[] = [];
	try {
		await login(first.request);
		await login(second.request);
		const created = await first.request.post(`${origin}/gotham/api/v1/decks`, { headers, data: { title: "Neighborhood briefing", slides } });
		const base = await created.json();
		ids.push(base.id);
		const path = `${origin}/gotham/api/v1/decks/${base.id}`;
		await Promise.all([a.goto(`${origin}/workspace/slidesHomeApp?deck=${base.id}`), b.goto(`${origin}/workspace/slidesHomeApp?deck=${base.id}`)]);
		await Promise.all([a.locator("#gx-sl-f-title").waitFor(), b.locator("#gx-sl-f-title").waitFor()]);
		const savedA = a.waitForResponse((response) => response.url() === path && response.request().method() === "PUT" && response.status() === 200);
		await a.locator("#gx-sl-f-body").fill("Library open until six");
		await savedA;
		const secondA = a.waitForResponse((response) => response.url() === path && response.request().method() === "PUT" && response.status() === 200);
		await a.locator("#gx-sl-f-body").fill("Library open until seven");
		await secondA;
		const titleSaved = a.waitForResponse((response) => response.url() === path && response.request().method() === "PUT" && response.status() === 200);
		await a.locator(".gx-artifact-title").click();
		const titleA = a.locator(".gx-artifact-title input");
		await titleA.fill("Shared library briefing");
		await titleA.press("Enter");
		await titleSaved;
		const titleRejected = b.waitForResponse((response) => response.url() === path && response.request().method() === "PUT" && response.status() === 409);
		await b.locator(".gx-artifact-title").click();
		const titleB = b.locator(".gx-artifact-title input");
		await titleB.fill("Garden draft title");
		await titleB.press("Enter");
		await titleRejected;
		expect((await (await first.request.get(path)).json()).title).toBe("Shared library briefing");
		await b.locator(".gx-sl-section").nth(1).click();
		const rejected = b.waitForResponse((response) => response.url() === path && response.request().method() === "PUT" && response.status() === 409);
		await b.locator("#gx-sl-f-body").fill("Garden volunteers arrive Sunday");
		await rejected;
		await b.getByRole("button", { name: "Save my draft as a new deck", exact: true }).waitFor();
		expect(await b.locator("#gx-sl-f-body").inputValue()).toBe("Garden volunteers arrive Sunday");
		expect((await (await first.request.get(path)).json()).slides.map((slide: { body: string }) => slide.body)).toEqual(["Library open until seven", "Spring planting", "Weekend stalls"]);
		const download = b.waitForEvent("download");
		await b.getByRole("button", { name: "Download my draft", exact: true }).click();
		const draft = JSON.parse(await Bun.file(await (await download).path()).text());
		expect(draft.slides[1].body).toBe("Garden volunteers arrive Sunday");
		await b.route("**/gotham/api/v1/decks", async (route) => route.request().method() === "POST" ? route.fulfill({ status: 503, body: "unavailable" }) : route.continue());
		await b.getByRole("button", { name: "Save my draft as a new deck", exact: true }).click();
		await b.getByText("Could not save draft copy. Your draft is still here. Try again or download it.", { exact: true }).waitFor();
		expect(await b.locator("#gx-sl-f-body").inputValue()).toBe("Garden volunteers arrive Sunday");
		await b.unroute("**/gotham/api/v1/decks");
		const recovered = b.waitForResponse((response) => response.url() === `${origin}/gotham/api/v1/decks` && response.request().method() === "POST" && response.ok());
		await b.getByRole("button", { name: "Save my draft as a new deck", exact: true }).click();
		const copy = await (await recovered).json();
		ids.push(copy.id);
		await b.waitForFunction((id) => new URLSearchParams(location.search).get("deck") === id, copy.id);
		expect(copy.id).not.toBe(base.id);
		expect(copy.title).toBe("Garden draft title (recovered draft)");
		expect(copy.slides[1].body).toBe("Garden volunteers arrive Sunday");
		expect(copy.revision).toBe(0);
		expect((await (await first.request.get(path)).json()).slides[0].body).toBe("Library open until seven");
		await b.reload();
		await b.locator(".gx-sl-section").nth(1).click();
		expect(await b.locator("#gx-sl-f-body").inputValue()).toBe("Garden volunteers arrive Sunday");
		await a.reload();
		await a.locator("#gx-sl-f-body").waitFor();
		expect(await a.locator("#gx-sl-f-body").inputValue()).toBe("Library open until seven");
	} finally {
		for (const id of ids) await first.request.delete(`${origin}/gotham/api/v1/decks/${id}`, { headers });
		await browser.close();
	}
});
