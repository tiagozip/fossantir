import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page, type Route } from "playwright";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const objects = [{ __apiName: "people", __primaryKey: "alpha", name: "Alpha" }, { __apiName: "people", __primaryKey: "beta", name: "Beta" }];

beforeAll(async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/object-search-race.tsx", import.meta.url).pathname], target: "browser" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			return new Response('<!doctype html><html><head><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	server?.stop(true);
});

const setup = async (nested = false, rejectTypes = false) => {
	const page = await browser.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const pending: Route[] = [];
	let failNextTypes = rejectTypes;
	await page.route("**/objectTypes?*", (route) => {
		if (failNextTypes) {
			failNextTypes = false;
			return route.fulfill({ status: 503, json: {} });
		}
		return route.fulfill({ json: { data: [{ apiName: "people", displayName: "Person", primaryKey: "id", properties: {} }] } });
	});
	await page.route("**/objects/people?*", (route) => { pending.push(route); });
	await page.goto(`http://127.0.0.1:${server.port}/${nested ? "?nested" : ""}`);
	if (nested) await page.getByRole("button", { name: "Open picker" }).click();
	await page.getByPlaceholder("Find object").waitFor();
	return { page, errors, pending };
};

const waitRequest = async (page: Page, pending: Route[], count: number) => {
	for (let i = 0; i < 100 && pending.length < count; i++) await page.waitForTimeout(20);
	expect(pending.length).toBe(count);
};
const release = async (route: Route) => {
	await route.fulfill({ json: { data: objects } });
};
const visibleHits = (page: Page) => page.getByRole("listbox").filter({ visible: true });

for (const action of ["clear", "escape", "outside", "unmount"] as const) {
	test(`pending shared search cannot reopen after ${action}`, async () => {
		const { page, pending, errors } = await setup();
		try {
			const input = page.getByPlaceholder("Find object");
			await input.fill("Alpha");
			await waitRequest(page, pending, 1);
			if (action === "clear") await input.fill("");
			if (action === "escape") await input.press("Escape");
			if (action === "outside") await page.getByRole("button", { name: "Outside", exact: true }).click();
			if (action === "unmount") await page.getByRole("button", { name: "Toggle picker" }).click();
			await release(pending[0]);
			await page.waitForTimeout(300);
			expect(await visibleHits(page).count()).toBe(0);
			expect(errors).toEqual([]);
		} finally { await page.close(); }
	});
}

test("new query wins over an older delayed search and a pointer selection clears it", async () => {
	const { page, pending, errors } = await setup();
	try {
		const input = page.getByPlaceholder("Find object");
		await input.fill("Alpha");
		await waitRequest(page, pending, 1);
		await input.fill("Beta");
		await waitRequest(page, pending, 2);
		await release(pending[1]);
		await visibleHits(page).getByText("Beta", { exact: true }).waitFor();
		await release(pending[0]);
		await page.waitForTimeout(300);
		expect(await visibleHits(page).getByText("Alpha", { exact: true }).count()).toBe(0);
		await visibleHits(page).getByText("Beta", { exact: true }).click();
		expect(await page.getByLabel("Picked object").textContent()).toBe("beta");
		expect(await input.inputValue()).toBe("");
		expect(errors).toEqual([]);
	} finally { await page.close(); }
});

test("metadata rejection is handled and the next query retries without a reload", async () => {
	const { page, errors, pending } = await setup(false, true);
	try {
		const input = page.getByPlaceholder("Find object");
		const response = page.waitForResponse((response) => response.url().includes("/objectTypes?"));
		await input.fill("Alpha");
		expect((await response).status()).toBe(503);
		await page.waitForTimeout(300);
		expect(await visibleHits(page).count()).toBe(0);
		expect(await page.getByRole("alert").getByText("Could not search objects", { exact: true }).isVisible()).toBe(true);
		await input.fill("Beta");
		await waitRequest(page, pending, 1);
		await release(pending[0]);
		await visibleHits(page).getByText("Beta", { exact: true }).waitFor();
		expect(errors).toEqual([]);
	} finally { await page.close(); }
});

test("closing a nested host popover invalidates pending results", async () => {
	const { page, pending, errors } = await setup(true);
	try {
		await page.getByPlaceholder("Find object").fill("Alpha");
		await waitRequest(page, pending, 1);
		await page.getByRole("button", { name: "Outside", exact: true }).click();
		await page.getByPlaceholder("Find object").waitFor({ state: "hidden" });
		await release(pending[0]);
		await page.waitForTimeout(300);
		expect(await visibleHits(page).count()).toBe(0);
		expect(errors).toEqual([]);
	} finally { await page.close(); }
});
