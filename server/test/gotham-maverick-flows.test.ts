import { afterAll, beforeAll, expect, test } from "bun:test";
import playwright from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Awaited<ReturnType<typeof playwright.chromium.launch>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_maverick_flows", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "maverick-flows-test",
	});
	cookie = (await login(server.origin, "admin", "maverick-flows-test")).cookie.split("=")[1];
	browser = await playwright.chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

const open = async () => {
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie, url: server.origin }]);
	await page.route("https://server.arcgisonline.com/**", (route) =>
		route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }),
	);
	return page;
};

test("rapid confirm clicks create one detection review and survive reload", async () => {
	const page = await open();
	try {
		let creates = 0;
		await page.route("**/gotham/api/v1/detections", async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			creates++;
			const response = await route.fetch();
			await new Promise((resolve) => setTimeout(resolve, 250));
			await route.fulfill({ response });
		});
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		const confirmBtn = page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm" });
		await confirmBtn.click();
		await confirmBtn.click();
		await page.waitForFunction(() => location.search.includes("review="));
		const rid = new URL(page.url()).searchParams.get("review");
		expect(rid).toBeTruthy();

		let acceptedCount = 0;
		const deadline = Date.now() + 10000;
		while (acceptedCount < 2 && Date.now() < deadline) {
			const res = await page.request.get(`${server.origin}/gotham/api/v1/detections/${rid}`);
			const data = await res.json();
			const boxes = Object.values(data.images ?? {}).flat() as { status: string }[];
			acceptedCount = boxes.filter((b) => b.status === "accepted").length;
			if (acceptedCount < 2) await Bun.sleep(100);
		}
		expect(acceptedCount).toBe(2);
		expect(creates).toBe(1);

		await page.reload();
		await page.locator(".gx-mv-card-accepted").nth(1).waitFor();
		expect(await page.locator(".gx-mv-card-accepted").count()).toBe(2);
	} finally {
		await page.close();
	}
}, 240_000);

test("a failed review save retains draft changes for retry through Artifact actions Save", async () => {
	const page = await open();
	try {
		let fail = true;
		let releaseFirst = () => {};
		const firstWrite = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		await page.route("**/gotham/api/v1/detections**", async (route) => {
			if (route.request().method() === "POST" && fail) {
				fail = false;
				await firstWrite;
				return route.fulfill({ status: 503, json: { error: "offline" } });
			}
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		await page.locator(".gx-mv-card-actions").getByRole("button", { name: "Confirm" }).click();
		await page.getByRole("status").getByText("Saving…").waitFor();
		releaseFirst();
		await page.getByText("Could not save").waitFor();
		expect(await page.locator(".gx-mv-card-accepted").count()).toBe(1);

		await page.getByRole("button", { name: "Artifact actions" }).click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).click();
		await page.waitForFunction(() => location.search.includes("review="));
		const rid = new URL(page.url()).searchParams.get("review");
		const saved = await (await page.request.get(`${server.origin}/gotham/api/v1/detections/${rid}`)).json();
		const boxes = Object.values(saved.images ?? {}).flat() as { status: string }[];
		expect(boxes.filter((b) => b.status === "accepted").length).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("save failure remains visible after the last unreviewed image leaves the queue", async () => {
	const page = await open();
	try {
		await page.route("**/objects/airports**", (route) => route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "one", __title: "Airport one", lat: 40, lon: -74 }] } }));
		for (const type of ["tracked_assets", "stores"]) await page.route(`**/objects/${type}**`, (route) => route.fulfill({ json: { data: [] } }));
		await page.route("**/gotham/api/v1/detections**", async (route) => {
			if (route.request().method() === "POST") return route.fulfill({ status: 503, json: { error: "offline" } });
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unreviewed" }).click();
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Confirm all shown" }).click();
		await page.getByText("No images match this view").waitFor();
		await page.getByText("Could not save").waitFor();
		const panel = page.locator(".gx-mv-panel");
		expect(await panel.getByText("Could not save").isVisible()).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("confirming when a linked review is unavailable is blocked instead of creating an unrelated review", async () => {
	const page = await open();
	try {
		let writes = 0;
		await page.route("**/gotham/api/v1/detections**", async (route) => {
			if (route.request().method() !== "GET") writes++;
			if (route.request().url().endsWith("/pending-review")) return route.fulfill({ status: 404, json: { error: "missing" } });
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/maverick?review=pending-review`);
		await page.locator(".gx-mv-card").first().waitFor();
		await page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm" }).click();
		await page.getByRole("alert").getByText("Could not load review").waitFor();
		expect(await page.getByRole("button", { name: "Retry loading review" }).isEnabled()).toBe(true);
		expect(writes).toBe(0);
		expect(new URL(page.url()).searchParams.get("review")).toBe("pending-review");
	} finally {
		await page.close();
	}
}, 240_000);

test("keyboard shortcuts relabel, confirm, dismiss, reset, and navigate detections and images without triggering on modifier combos", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();

		const initialTotal = await page.locator(".gx-mv-card").count();
		await page.keyboard.press("Control+a");
		expect(await page.locator(".gx-mv-card-accepted").count()).toBe(0);

		await page.keyboard.press("3");
		await page.locator(".gx-mv-card.gx-on .gx-mv-card-title:has-text('Vessel detection')").waitFor();

		await page.keyboard.press("a");
		await page.locator(".gx-mv-card-accepted").first().waitFor();
		if (initialTotal > 1) {
			const secondActive = await page.locator(".gx-mv-card").nth(1).evaluate((el) => el.classList.contains("gx-on"));
			expect(secondActive).toBe(true);
		}

		await page.keyboard.press("k");
		const firstActive = await page.locator(".gx-mv-card").first().evaluate((el) => el.classList.contains("gx-on"));
		expect(firstActive).toBe(true);

		await page.keyboard.press("u");
		expect(await page.locator(".gx-mv-card-accepted").count()).toBe(0);

		await page.keyboard.press("r");
		await page.locator(".gx-mv-card-rejected").first().waitFor();

		const clockBefore = await page.locator(".gx-mv-clock").textContent();
		await page.keyboard.press("n");
		await page.waitForFunction((prev) => document.querySelector(".gx-mv-clock")?.textContent !== prev, clockBefore);
		await page.keyboard.press("p");
		expect(await page.locator(".gx-mv-clock").textContent()).toBe(clockBefore);
	} finally {
		await page.close();
	}
}, 240_000);

test("filtered queue counter and Previous image stay in bounds after reviewing its last image", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unreviewed", exact: true }).click();
		const firstImage = await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label");
		const firstCount = await page.locator(".gx-mv-card").count();
		const before = await page.locator(".gx-mv-thumb").count();
		const confirm = page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm", exact: true });
		for (let i = 0; i < firstCount; i++) await confirm.click();
		await page.waitForFunction((n) => document.querySelectorAll(".gx-mv-thumb").length === n - 1, before);
		expect(await page.locator(".gx-mv-thumb.gx-on").getAttribute("aria-label")).not.toBe(firstImage);
		expect((await page.locator(".gx-mv-card.gx-on .gx-mv-badge").textContent())?.trim()).toBe("1");
		const total = await page.locator(".gx-mv-thumb").count();
		await page.getByRole("button", { name: "Last image", exact: true }).click();
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Confirm all shown", exact: true }).click();
		await page.waitForFunction((n) => document.querySelectorAll(".gx-mv-thumb").length === n - 1, total);
		expect((await page.locator(".gx-mv-clock").textContent())?.trim()).toBe(`${total - 1} / ${total - 1}`);
		await page.getByRole("button", { name: "Previous image", exact: true }).click();
		expect((await page.locator(".gx-mv-clock").textContent())?.trim()).toBe(`${total - 2} / ${total - 1}`);
	} finally {
		await page.close();
	}
}, 240_000);

test("classification, Dismiss all shown and reset retain each detection's review state", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/maverick`);
		const cards = page.locator(".gx-mv-card");
		await cards.first().waitFor();
		const count = await cards.count();
		await cards.first().locator(".gx-mv-card-body .gx-mv-select").click();
		await page.getByRole("menuitem", { name: "Vessel" }).click();
		await cards.first().locator(".gx-mv-card-title", { hasText: "Vessel detection" }).waitFor();
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Dismiss all shown" }).click();
		await page.waitForFunction((n) => document.querySelectorAll(".gx-mv-card-rejected").length === n, count);
		await page.waitForFunction(() => new URLSearchParams(location.search).has("review"));
		const rid = new URL(page.url()).searchParams.get("review");
		expect(rid).toBeTruthy();
		const resetWrite = page.waitForResponse((response) => {
			const request = response.request();
			if (request.method() !== "PUT" || !request.url().endsWith(`/detections/${rid}`)) return false;
			const records = Object.values(request.postDataJSON().images ?? {})[0];
			return Array.isArray(records) && records.some((box) => box.label === "Vessel" && box.status === "pending");
		});
		await cards.first().getByRole("button", { name: "Reset" }).click();
		await cards.first().locator(".gx-mv-card-sub", { hasText: "Unreviewed" }).waitFor();
		const saved = await (await resetWrite).json();
		const records = Object.values(saved.images ?? {})[0] as { label: string; status: string }[];
		expect(records.some((record) => record.label === "Vessel" && record.status === "pending")).toBe(true);
		expect(records.filter((box) => box.status === "rejected").length).toBe(count - 1);
		await page.reload();
		await cards.first().locator(".gx-mv-card-title", { hasText: "Vessel detection" }).waitFor();
		expect(await page.locator(".gx-mv-card-rejected").count()).toBe(count - 1);
	} finally {
		await page.close();
	}
}, 240_000);

test("image transport respects queue boundaries and Open dossier preserves the selected object", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		const total = await page.locator(".gx-mv-thumb").count();
		expect(await page.getByRole("button", { name: "First image", exact: true }).isDisabled()).toBe(true);
		expect(await page.getByRole("button", { name: "Previous image", exact: true }).isDisabled()).toBe(true);
		await page.getByRole("button", { name: "Next image", exact: true }).click();
		expect((await page.locator(".gx-mv-clock").textContent())?.trim()).toBe(`2 / ${total}`);
		await page.getByRole("button", { name: "Last image", exact: true }).click();
		expect((await page.locator(".gx-mv-clock").textContent())?.trim()).toBe(`${total} / ${total}`);
		expect(await page.getByRole("button", { name: "Next image", exact: true }).isDisabled()).toBe(true);
		expect(await page.getByRole("button", { name: "Last image", exact: true }).isDisabled()).toBe(true);
		await page.getByRole("button", { name: "Previous image", exact: true }).click();
		expect((await page.locator(".gx-mv-clock").textContent())?.trim()).toBe(`${total - 1} / ${total}`);
		await page.getByRole("button", { name: "First image", exact: true }).click();
		expect((await page.locator(".gx-mv-clock").textContent())?.trim()).toBe(`1 / ${total}`);
		await page.getByRole("button", { name: "Open dossier", exact: true }).click();
		await page.waitForFunction(() => location.pathname === "/workspace/dossier");
		expect(new URL(page.url()).searchParams.get("object")).toMatch(/^airports\//);
	} finally {
		await page.close();
	}
}, 240_000);

test("keyboard events on the confidence slider and open menus do not trigger review shortcuts", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		const clock = await page.locator(".gx-mv-clock").textContent();
		const slider = page.getByRole("slider");
		await slider.focus();
		const before = Number(await slider.getAttribute("aria-valuenow"));
		await page.keyboard.press("ArrowRight");
		expect(Number(await slider.getAttribute("aria-valuenow"))).toBeGreaterThan(before);
		expect(await page.locator(".gx-mv-clock").textContent()).toBe(clock);

		for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
		expect(Number(await slider.getAttribute("aria-valuenow"))).toBe(1);
		expect(await page.locator(".gx-mv-card").count()).toBe(0);
		expect(await page.locator(".gx-mv-box").count()).toBe(0);
		for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowLeft");
		expect(Number(await slider.getAttribute("aria-valuenow"))).toBe(0);
		expect(await page.locator(".gx-mv-card").count()).toBeGreaterThan(0);

		await page.getByRole("button", { name: "Actions", exact: true }).click();
		const menuItem = page.getByRole("menuitem", { name: "Dismiss all shown" });
		await menuItem.focus();
		await page.keyboard.press("a");
		expect(await page.locator(".gx-mv-card-accepted").count()).toBe(0);
		expect(await page.locator(".gx-mv-card-rejected").count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("Actions Confirm all shown, AI detections legend, Show filter, image strip and Send to Gaia work end to end", async () => {
	const page = await open();
	try {
		await page.goto(`${server.origin}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();

		const initialCards = await page.locator(".gx-mv-card").count();
		expect(initialCards).toBeGreaterThan(0);

		await page.getByRole("button", { name: "Hide detections" }).click();
		expect(await page.locator(".gx-mv-box").count()).toBe(0);
		await page.getByRole("button", { name: "Show detections" }).click();
		expect(await page.locator(".gx-mv-box").count()).toBe(initialCards);

		const firstCheckbox = page.locator(".gx-mv-legend-row input[type='checkbox']").first();
		await firstCheckbox.uncheck({ force: true });
		await firstCheckbox.check({ force: true });

		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Confirm all shown" }).click();
		await page.waitForFunction((n) => document.querySelectorAll(".gx-mv-card-accepted").length === n, initialCards);

		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.getByRole("menuitem", { name: "Reviewed", exact: true }).click();
		expect(await page.locator(".gx-mv-thumb").count()).toBe(1);

		await page.getByRole("button", { name: "Reviewed", exact: true }).click();
		await page.getByRole("menuitem", { name: "All images", exact: true }).click();
		await page.locator(".gx-mv-thumb").nth(1).click();
		expect(await page.locator(".gx-mv-clock").textContent()).toMatch(/^2\s*\//);

		const sendBtn = page.getByRole("button", { name: "Send to Gaia" });
		expect(await sendBtn.isDisabled()).toBe(false);
		await sendBtn.click();
		await page.waitForFunction(() => location.pathname.includes("gaiaHomeApp"));
		const refs = await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.workspace") ?? "[]"));
		expect(refs.length).toBeGreaterThan(0);
	} finally {
		await page.close();
	}
}, 240_000);
