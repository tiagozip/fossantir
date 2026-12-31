import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";
import { login } from "./auth-server";

const liveOrigin = process.env.WARROOM_STATES_ORIGIN;
const localOrigin = "http://localhost:8954";

const withWarRoom = async (visit: (page: Page, origin: string) => Promise<void>) => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		if (liveOrigin) {
			const { cookie } = await login(liveOrigin, "admin", process.env.FOSSANTIR_ADMIN_PASSWORD ?? "warroom-states-pass");
			await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice(cookie.indexOf("=") + 1), url: liveOrigin }]);
			await visit(page, liveOrigin);
			return;
		}
		const previous = process.env.FOSSANTIR_PRODUCT;
		process.env.FOSSANTIR_PRODUCT = "gotham";
		const { default: gotham, gothamWorkspacePage } = await import("../services/gotham").finally(() => {
			if (previous === undefined) delete process.env.FOSSANTIR_PRODUCT;
			else process.env.FOSSANTIR_PRODUCT = previous;
		});
		const { product, setProduct } = await import("../lib/product-flavor");
		const priorProduct = product();
		if (priorProduct !== "gotham") await setProduct("gotham");
		const rooms: Record<string, unknown>[] = [];
		try {
			await page.route("**/*", async (route) => {
				const url = new URL(route.request().url());
				if (url.origin !== localOrigin) return route.abort();
				const path = url.pathname;
				if (path === "/workspace/operation") {
					const shell = gothamWorkspacePage(path);
					if (!shell) throw new Error("War Room shell unavailable");
					return route.fulfill({ contentType: "text/html", body: await shell.text() });
				}
				if (path.startsWith("/gotham/assets/")) {
					const response = await gotham.handle({ req: new Request(url), method: "GET", path, url, body: async () => undefined });
					if (!response) return route.abort();
					return route.fulfill({ contentType: response.headers.get("content-type") ?? undefined, body: await response.text() });
				}
				if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "u-admin", username: "admin", displayName: "Admin User", initials: "AU" } });
				if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { "u-admin": { id: "u-admin", username: "admin", displayName: "Admin User", initials: "AU" } } } });
				if (path === "/gotham/api/users") return route.fulfill({ json: { data: [{ id: "u-admin", username: "admin", displayName: "Admin User", initials: "AU" }] } });
				if (path === "/gotham/api/groups") return route.fulfill({ json: { data: [] } });
				if (path === "/gotham/api/settings" || path === "/gotham/api/users/me/prefs") return route.fulfill({ json: {} });
				if (path === "/gotham/api/v1/rooms" && route.request().method() === "GET") return route.fulfill({ json: { data: rooms } });
				if (path === "/gotham/api/v1/rooms" && route.request().method() === "POST") {
					const body = route.request().postDataJSON() as Record<string, unknown>;
					const now = new Date().toISOString();
					const created = { id: `room-${rooms.length + 1}`, createdAt: now, updatedAt: now, ...body };
					rooms.unshift(created);
					return route.fulfill({ json: created });
				}
				if (path.startsWith("/gotham/api/v1/rooms/") && route.request().method() === "PUT") {
					const id = path.slice("/gotham/api/v1/rooms/".length);
					const body = route.request().postDataJSON() as Record<string, unknown>;
					const idx = rooms.findIndex((r) => r.id === id);
					const updated = { ...(idx >= 0 ? rooms[idx] : { id }), ...body, updatedAt: new Date().toISOString() };
					if (idx >= 0) rooms[idx] = updated;
					return route.fulfill({ json: updated });
				}
				if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/ontologies/")) return route.fulfill({ json: { data: [] } });
				return route.fulfill({ json: {} });
			});
			await visit(page, localOrigin);
		} finally {
			if (priorProduct !== "gotham") await setProduct(priorProduct);
		}
	} finally {
		await browser.close();
	}
};

test("room list distinguishes loading, failure and empty with retry", async () => {
	await withWarRoom(async (page, origin) => {
		const gate = Promise.withResolvers<void>();
		let failed = true;
		let gets = 0;
		await page.route("**/gotham/api/v1/rooms", async (route) => {
			gets++;
			await gate.promise;
			if (failed) return route.fulfill({ status: 503 });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("status", { name: "Loading rooms", exact: true }).waitFor();
		expect(await page.getByText("No room open", { exact: true }).count()).toBe(0);
		gate.resolve();
		const failure = page.getByRole("alert").filter({ hasText: "Could not load rooms." });
		await failure.waitFor();
		expect(await failure.evaluate((element) => [element.classList.contains("bp6-callout"), element.classList.contains("bp6-intent-danger"), getComputedStyle(element).backgroundColor !== "rgba(0, 0, 0, 0)", element.textContent?.includes("War Room failed to load")])).toEqual([true, true, true, true]);
		expect(await page.getByRole("status", { name: "Loading rooms", exact: true }).count()).toBe(0);
		expect(await page.getByText("No room open", { exact: true }).count()).toBe(0);
		failed = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByText("No room open", { exact: true }).waitFor();
		expect(await page.getByRole("alert").count()).toBe(0);
		expect(gets).toBeGreaterThanOrEqual(2);
	});
});

test("failed retries restore keyboard focus to retry controls", async () => {
	await withWarRoom(async (page, origin) => {
		const gate = Promise.withResolvers<void>();
		const second = Promise.withResolvers<void>();
		let stage = 0;
		await page.route("**/gotham/api/v1/rooms", async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			if (stage === 1) await gate.promise;
			if (stage === 2) await second.promise;
			return route.fulfill({ status: 503 });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("alert").filter({ hasText: "Could not load rooms." }).waitFor();
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		stage = 1;
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("status", { name: "Loading rooms", exact: true }).waitFor();
		gate.resolve();
		await retry.waitFor();
		expect(await retry.evaluate((element) => element === document.activeElement)).toBe(true);
		stage = 2;
		await page.keyboard.press("Enter");
		await page.getByRole("status", { name: "Loading rooms", exact: true }).waitFor();
		const other = page.getByRole("button", { name: "Open applications" });
		await other.focus();
		second.resolve();
		await retry.waitFor();
		expect(await other.evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

test("a failed background refresh keeps rooms visible and offers retry", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "repairs", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		const refresh = Promise.withResolvers<void>();
		let refreshing = false;
		let gets = 0;
		await page.clock.install();
		await page.route("**/gotham/api/v1/rooms", async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			if (!refreshing) return route.fulfill({ json: { data: [room] } });
			gets++;
			if (gets === 1) return route.fulfill({ status: 503 });
			if (gets === 2) {
				await refresh.promise;
				return route.fulfill({ status: 503 });
			}
			return route.fulfill({ json: { data: [room] } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary", exact: true }).waitFor();
		refreshing = true;
		await page.clock.fastForward(8000);
		await page.getByRole("alert").filter({ hasText: "Could not refresh rooms." }).waitFor();
		expect(await page.getByRole("heading", { name: "Room summary", exact: true }).isVisible()).toBe(true);
		const retry = page.getByRole("alert").getByRole("button", { name: "Retry" });
		await retry.focus();
		await page.keyboard.press("Enter");
		expect(await page.getByRole("alert").locator("button").isDisabled()).toBe(true);
		refresh.resolve();
		await page.waitForFunction(() => !document.querySelector("[role='alert'] .bp6-loading"));
		expect(await retry.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await page.getByRole("alert").waitFor({ state: "detached" });
		expect(gets).toBe(3);
	});
});

test("refresh failure is recoverable when the room collection is empty", async () => {
	await withWarRoom(async (page, origin) => {
		let refreshing = false;
		let gets = 0;
		await page.clock.install();
		await page.route("**/gotham/api/v1/rooms", async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			if (!refreshing) return route.fulfill({ json: { data: [] } });
			gets++;
			if (gets === 1) return route.fulfill({ status: 503 });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByText("No room open", { exact: true }).waitFor();
		refreshing = true;
		await page.clock.fastForward(8000);
		const alert = page.getByRole("alert").filter({ hasText: "Could not refresh rooms." });
		await alert.waitFor();
		expect(await page.getByText("No room open", { exact: true }).isVisible()).toBe(true);
		await alert.getByRole("button", { name: "Retry" }).click();
		await alert.waitFor({ state: "detached" });
		expect(gets).toBe(2);
	});
});

test("a deep-linked room failure remains distinct from an empty collection and retries", async () => {
	await withWarRoom(async (page, origin) => {
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [] } }));
		let attempts = 0;
		const second = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/rooms/recover", async (route) => {
			attempts++;
			if (attempts === 1) return route.fulfill({ status: 503 });
			if (attempts === 2) {
				await second.promise;
				return route.fulfill({ status: 503 });
			}
			await gate.promise;
			return route.fulfill({ json: { id: "recover", title: "Recovered", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", tasks: [], objects: [], log: [] } });
		});
		await page.goto(`${origin}/workspace/operation?room=recover`);
		await page.getByText("Could not open room", { exact: true }).waitFor();
		expect(await page.getByText("No room open", { exact: true }).count()).toBe(0);
		const retryButton = page.getByRole("button", { name: "Retry", exact: true });
		await retryButton.focus();
		const failedRetry = page.waitForRequest((request) => request.url().endsWith("/rooms/recover"));
		await page.keyboard.press("Enter");
		await failedRetry;
		expect(await page.locator(".bp6-non-ideal-state .bp6-loading").count()).toBe(1);
		second.resolve();
		await page.waitForFunction(() => document.querySelector(".bp6-non-ideal-state .bp6-loading") === null);
		expect(await retryButton.evaluate((element) => element === document.activeElement)).toBe(true);
		const retryRequest = page.waitForRequest((request) => request.url().endsWith("/rooms/recover"));
		await page.keyboard.press("Enter");
		await retryRequest;
		gate.resolve();
		await page.getByRole("heading", { name: "Room summary", exact: true }).waitFor();
		expect(attempts).toBe(3);
	});
});

test("a stale room list cannot erase a room created while polling", async () => {
	await withWarRoom(async (page, origin) => {
		const gate = Promise.withResolvers<void>();
		let hold = false;
		const polling = Promise.withResolvers<void>();
		await page.clock.install();
		await page.route("**/gotham/api/v1/rooms", async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			if (!hold) return route.fulfill({ json: { data: [] } });
			hold = false;
			polling.resolve();
			await gate.promise;
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByText("No room open", { exact: true }).waitFor();
		hold = true;
		await page.clock.fastForward(8000);
		await polling.promise;
		await page.getByRole("button", { name: "New room", exact: true }).first().click();
		await page.getByRole("textbox", { name: "Room title" }).fill("Maintenance");
		await page.getByRole("button", { name: "Create room", exact: true }).click();
		await page.getByRole("heading", { name: "Room summary", exact: true }).waitFor();
		const finished = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/rooms") && response.request().method() === "GET");
		gate.resolve();
		await finished;
		await page.waitForTimeout(100);
		expect(await page.getByRole("heading", { name: "Room summary", exact: true }).isVisible()).toBe(true);
		expect(await page.getByText("No room open", { exact: true }).count()).toBe(0);
	});
});

test("keyboard focus stays inside the facet rail and selections are announced", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "repairs", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "monitoring", tasks: [], objects: [], log: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		const side = page.getByRole("complementary", { name: "Facets" });
		const facet = side.getByRole("button", { name: /^Repairs/ });
		await side.getByLabel("Collapse facets").focus();
		await page.keyboard.press("Tab");
		expect(await facet.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
		expect(await facet.evaluate((el) => getComputedStyle(el).outlineOffset)).toBe("-2px");
		expect(await facet.getAttribute("aria-pressed")).toBe("true");
		const status = side.getByRole("button", { name: /^Monitoring/ });
		await status.click();
		expect(await status.getAttribute("aria-pressed")).toBe("true");
		await status.click();
		expect(await status.getAttribute("aria-pressed")).toBe("false");
		const tabs = page.locator(".gx-wr-tabs");
		await tabs.getByRole("button", { name: "Tasks" }).click();
		expect(await tabs.getByRole("button", { pressed: true }).allTextContents()).toEqual(["Tasks"]);
		await tabs.getByRole("button", { name: "Log", exact: true }).click();
		expect(await page.getByText("No updates", { exact: true }).isVisible()).toBe(true);
		const filter = page.locator(".gx-wr-filter").filter({ hasText: "Status:" });
		await filter.click();
		await page.getByRole("menuitemradio", { checked: true, name: "Monitoring" }).waitFor();
		expect(await page.getByRole("menuitemradio", { checked: true }).allTextContents()).toEqual(["Monitoring"]);
		await page.getByRole("menuitemradio", { name: "Active", exact: true }).click();
		await page.getByRole("menuitemradio", { name: "Active", exact: true }).waitFor({ state: "detached" });
		await filter.click();
		await page.getByRole("menuitemradio", { checked: true, name: "Active", exact: true }).waitFor();
		expect(await page.getByRole("menuitemradio", { checked: true }).allTextContents()).toEqual(["Active"]);
	});
});

test("copy room link reports clipboard success and failure", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "repairs", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } }));
		const actions = page.getByRole("button", { name: "Room actions" });
		await actions.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		const copied = page.getByRole("status").filter({ hasText: "Room link copied." });
		await copied.waitFor();
		const dismiss = page.getByRole("button", { name: "Dismiss notice" });
		await dismiss.focus();
		await page.keyboard.press("Enter");
		await copied.waitFor({ state: "detached" });
		expect(await actions.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("Denied")) } }));
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await page.getByRole("status").filter({ hasText: "Could not copy room link." }).waitFor();
	});
});

test("failed keyboard assignment notice returns focus to the task row after dismissal", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "assign", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "inspect", text: "Inspect pumps", owner: "", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.route("**/gotham/api/users/me", (route) => route.fulfill({ status: 503 }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		const row = page.getByRole("row").filter({ hasText: "Inspect pumps" });
		await row.click();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Assign to me" }).click();
		const notice = page.locator(".gx-wr-notice").filter({ hasText: "Could not assign the task." });
		await notice.waitFor();
		const dismiss = notice.getByRole("button", { name: "Dismiss notice" });
		await dismiss.focus();
		await page.keyboard.press("Enter");
		await notice.waitFor({ state: "detached" });
		expect(await row.evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

test("a late assignment failure does not label a newly selected room", async () => {
	await withWarRoom(async (page, origin) => {
		const first = { id: "assign-first", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "inspect", text: "Inspect pumps", owner: "", done: false }] };
		const second = { ...first, id: "assign-second", title: "Stock", updatedAt: "2026-01-01", tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [first, second] } }));
		const failure = Promise.withResolvers<void>();
		await page.route("**/gotham/api/users/me", async (route) => {
			await failure.promise;
			return route.fulfill({ status: 503 });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		const row = page.getByRole("row").filter({ hasText: "Inspect pumps" });
		await row.click();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Assign to me" }).click();
		await page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Stock/ }).click();
		await page.locator(".gx-wr-title").filter({ hasText: "Stock" }).waitFor();
		failure.resolve();
		await page.waitForTimeout(500);
		expect(await page.getByText("Could not assign the task. Try again.", { exact: true }).count()).toBe(0);
	});
});

test("facet context copies the targeted room and reports clipboard results", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "repairs", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		const other = { ...room, id: "stock", title: "Stock", updatedAt: "2026-01-01" };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room, other] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (text: string) => { (window as unknown as { copied: string }).copied = text; return Promise.resolve(); } } }));
		const stock = page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Stock/ });
		await stock.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await page.getByRole("status").filter({ hasText: '"Stock" link copied.' }).waitFor();
		expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(`${origin}/workspace/operation?room=stock`);
		expect(await page.locator(".gx-wr-title").innerText()).toBe("Repairs");
		await page.getByRole("button", { name: "Dismiss notice" }).click();
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("Denied")) } }));
		await stock.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await page.getByRole("status").filter({ hasText: 'Could not copy "Stock" link.' }).waitFor();
		expect(await page.locator(".gx-wr-title").innerText()).toBe("Repairs");
		await page.getByRole("button", { name: "Dismiss notice" }).click();
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => new Promise((_resolve, reject) => { (window as unknown as { rejectCopy: () => void }).rejectCopy = () => reject(new Error("Denied")); }) } });
		});
		await stock.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await stock.click();
		await page.locator(".gx-wr-title").filter({ hasText: "Stock" }).waitFor();
		await page.evaluate(() => (window as unknown as { rejectCopy: () => void }).rejectCopy());
		await page.waitForTimeout(100);
		expect(await page.getByRole("status").filter({ hasText: "Could not copy" }).count()).toBe(0);
	});
});

test("late clipboard failures do not label a newly selected room", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "repairs", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		const other = { ...room, id: "stock", title: "Stock", updatedAt: "2026-01-01" };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room, other] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.evaluate(() => {
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => new Promise((_resolve, reject) => { (window as unknown as { rejectCopy: () => void }).rejectCopy = () => reject(new Error("Denied")); }) } });
		});
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Stock/ }).click();
		await page.locator(".gx-wr-title").filter({ hasText: "Stock" }).waitFor();
		await page.evaluate(() => (window as unknown as { rejectCopy: () => void }).rejectCopy());
		await page.getByRole("status").filter({ hasText: "Could not copy room link." }).waitFor({ state: "visible", timeout: 500 }).then(
			() => { throw new Error("Clipboard failure appeared on a different room"); },
			(error: Error) => { if (error.name !== "TimeoutError") throw error; },
		);
		expect(await page.getByRole("status").filter({ hasText: "Could not copy room link." }).count()).toBe(0);
	});
});

test("switching rooms clears the previous room's owner filter", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "repairs", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "one", text: "Inspect pumps", owner: "team-one", done: false }] };
		const other = { ...room, id: "stock", title: "Stock", updatedAt: "2026-01-01", tasks: [{ id: "two", text: "Count spares", owner: "team-two", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room, other] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.locator(".gx-wr-tabs").getByRole("button", { name: "Tasks" }).click();
		const owner = page.locator(".gx-wr-filter").filter({ hasText: "Owner:" });
		await owner.click();
		await page.getByRole("menuitemradio", { name: /^team-one/ }).click();
		expect(await owner.textContent()).toContain("team-one");
		await page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Stock/ }).click();
		await page.getByRole("cell", { name: "Count spares", exact: true }).waitFor();
		expect(await owner.textContent()).toContain("All");
	});
});

test("unassigned owner is distinct from All and can be cleared", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "repairs", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "one", text: "Inspect pumps", owner: "", done: false }, { id: "two", text: "Count spares", owner: "team-two", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.locator(".gx-wr-tabs").getByRole("button", { name: "Tasks" }).click();
		const facet = page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Unassigned/ });
		expect(await facet.getAttribute("aria-pressed")).toBe("false");
		await facet.click();
		expect(await facet.getAttribute("aria-pressed")).toBe("true");
		expect(await page.getByRole("cell", { name: "Inspect pumps", exact: true }).count()).toBe(1);
		expect(await page.getByRole("cell", { name: "Count spares", exact: true }).count()).toBe(0);
		const owner = page.locator(".gx-wr-filter").filter({ hasText: "Owner:" });
		expect(await owner.textContent()).toContain("Unassigned");
		await owner.click();
		await page.getByRole("menuitemradio", { checked: true, name: /^Unassigned/ }).waitFor();
		await page.getByRole("menuitemradio", { name: "All", exact: true }).click();
		await page.getByRole("cell", { name: "Count spares", exact: true }).waitFor();
		await owner.click();
		await page.getByRole("menuitemradio", { checked: true, name: "All", exact: true }).waitFor();
		expect(await facet.getAttribute("aria-pressed")).toBe("false");
	});
});

test("room writes serialize newer edits and retry the retained draft after failure", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "save-me", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", tasks: [], objects: [], log: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		const first = Promise.withResolvers<void>();
		const retry = Promise.withResolvers<void>();
		const writes: { text: string }[][] = [];
		await page.route("**/gotham/api/v1/rooms/save-me", async (route) => {
			const body = route.request().postDataJSON();
			writes.push(body.tasks);
			if (writes.length === 1) await first.promise;
			if (writes.length === 2) return route.fulfill({ status: 503 });
			if (writes.length === 3) {
				await retry.promise;
				return route.fulfill({ status: 503 });
			}
			return route.fulfill({ json: { ...room, ...body } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		const input = page.getByRole("textbox", { name: "Add a task" });
		await input.fill("Inspect pumps");
		const firstWrite = page.waitForRequest((request) => request.url().endsWith("/rooms/save-me") && request.method() === "PUT");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await firstWrite;
		await input.fill("Check valves");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.waitForTimeout(400);
		expect(writes).toHaveLength(1);
		first.resolve();
		const error = page.getByRole("alert").filter({ hasText: "Could not save changes to Repairs." });
		await error.waitFor();
		expect(writes[1].map((task) => task.text)).toEqual(["Inspect pumps", "Check valves"]);
		expect(await page.getByRole("cell", { name: "Check valves", exact: true }).count()).toBe(1);
		const button = error.getByRole("button", { name: "Retry" });
		await button.focus();
		await page.keyboard.press("Enter");
		const pendingButton = error.getByRole("button");
		await pendingButton.waitFor();
		expect(await pendingButton.isDisabled()).toBe(true);
		retry.resolve();
		await page.waitForFunction(() => !document.querySelector("[role='alert'] .bp6-loading"));
		expect(await button.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await error.waitFor({ state: "detached" });
		expect(writes).toHaveLength(4);
		expect(writes[2]).toEqual(writes[1]);
		expect(writes[3]).toEqual(writes[1]);
	});
});

test("a failed room deletion stays open and announces its retryable error", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "delete-fails", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.route("**/gotham/api/v1/rooms/delete-fails", (route) => route.fulfill({ status: 503 }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		const dialog = page.getByRole("alertdialog");
		await dialog.getByRole("button", { name: "Delete room", exact: true }).click();
		const error = dialog.getByRole("alert").filter({ hasText: "Could not delete the room. Try again." });
		await error.waitFor();
		expect(await dialog.isVisible()).toBe(true);
		expect(await dialog.getByRole("button", { name: "Delete room", exact: true }).isDisabled()).toBe(false);
	});
});

test("a deleted room ignores a late failed save", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "remove-me", title: "Retired", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", tasks: [], objects: [], log: [] };
		const other = { ...room, id: "still-open", title: "Ongoing", updatedAt: "2026-01-01" };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room, other] } }));
		const gate = Promise.withResolvers<void>();
		await page.route("**/gotham/api/v1/rooms/remove-me", async (route) => {
			if (route.request().method() === "DELETE") return route.fulfill({ status: 204 });
			await gate.promise;
			return route.fulfill({ status: 503 });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByRole("textbox", { name: "Add a task" }).fill("Review");
		const put = page.waitForRequest((request) => request.url().endsWith("/rooms/remove-me") && request.method() === "PUT");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await put;
		await page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Retired/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		await page.getByRole("button", { name: "Delete room", exact: true }).click();
		await page.locator(".gx-wr-title").filter({ hasText: "Ongoing" }).waitFor();
		const response = page.waitForResponse((result) => result.url().endsWith("/rooms/remove-me") && result.request().method() === "PUT");
		gate.resolve();
		await response;
		await page.getByRole("alert").filter({ hasText: "Could not save changes" }).waitFor({ state: "visible", timeout: 500 }).then(
			() => { throw new Error("Deleted room surfaced a stale save failure"); },
			(error: Error) => { if (error.name !== "TimeoutError") throw error; },
		);
		expect(await page.getByRole("alert").count()).toBe(0);
	});
});

test("canceling a new room clears the draft on reopen", async () => {
	await withWarRoom(async (page, origin) => {
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [] } }));
		await page.goto(`${origin}/workspace/operation`);
		const open = page.getByRole("button", { name: "New room", exact: true });
		await open.click();
		const dialog = page.getByRole("dialog", { name: "New room" });
		const title = dialog.getByRole("textbox", { name: "Room title" });
		await title.fill("Discarded draft");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "New room");
		expect(await open.evaluate((element) => element === document.activeElement)).toBe(true);
		await open.click();
		expect(await title.inputValue()).toBe("");
		expect(await dialog.getByRole("button", { name: "Create room" }).isDisabled()).toBe(true);
	});
});

test("room creation prevents duplicate submission and keeps the draft on failure", async () => {
	await withWarRoom(async (page, origin) => {
		const gate = Promise.withResolvers<void>();
		let posts = 0;
		await page.route("**/gotham/api/v1/rooms", async (route) => {
			if (route.request().method() === "GET") return route.fulfill({ json: { data: [] } });
			posts++;
			await gate.promise;
			return route.fulfill({ status: 503 });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "New room", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "New room" });
		const title = dialog.getByRole("textbox", { name: "Room title" });
		await title.fill("Tidal response");
		await dialog.getByRole("button", { name: "Create room" }).focus();
		await dialog.getByRole("button", { name: "Create room" }).evaluate((button: HTMLButtonElement) => {
			button.click();
			button.click();
		});
		await page.waitForFunction(() => document.querySelector(".gx-wr-dialog .bp6-loading") !== null);
		expect(await title.isDisabled()).toBe(true);
		expect(await dialog.getByRole("button", { name: "Cancel" }).isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		expect(await dialog.isVisible()).toBe(true);
		gate.resolve();
		const createError = dialog.getByRole("alert").filter({ hasText: "Could not create room. Try again." });
		await createError.waitFor();
		expect(await createError.evaluate((element) => [element.classList.contains("bp6-callout"), element.classList.contains("bp6-intent-danger"), element.getBoundingClientRect().bottom <= (element.closest(".bp6-dialog-body")?.getBoundingClientRect().bottom ?? 0) + 0.5])).toEqual([true, true, true]);
		expect(await dialog.getByRole("button", { name: "Create room" }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await title.inputValue()).toBe("Tidal response");
		expect(posts).toBe(1);
		await page.unroute("**/gotham/api/v1/rooms");
		await dialog.getByRole("button", { name: "Create room" }).click();
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		expect(await page.getByText("Tidal response", { exact: false }).count()).toBeGreaterThan(0);
	});
});

test("copy and save notices render as contained callouts with their actions", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "notice", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", tasks: [], objects: [], log: [] };
		await page.clock.install();
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.route("**/gotham/api/v1/rooms/notice", (route) => route.fulfill({ status: 503 }));
		await page.setViewportSize({ width: 480, height: 700 });
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary", exact: true }).waitFor();
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("Denied")) } }));
		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Copy link" }).click();
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByRole("textbox", { name: "Add a task" }).fill("Inspect pumps");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.clock.fastForward(500);
		await page.getByRole("alert").filter({ hasText: "Could not save changes to Repairs." }).waitFor();
		const measure = () =>
			page.evaluate(() => {
				const main = document.querySelector(".gx-wr-main")?.getBoundingClientRect();
				return [...document.querySelectorAll(".gx-wr-main > .gx-wr-notice")].map((element) => {
					const box = element.getBoundingClientRect();
					const style = getComputedStyle(element);
					const button = element.querySelector("button")?.getBoundingClientRect();
					return { text: element.textContent ?? "", background: style.backgroundColor, left: box.left - (main?.left ?? 0), right: box.right - (main?.right ?? 0), button: button ? button.right - box.right : 0 };
				});
			});
		const notices = await measure();
		expect(notices.length).toBe(2);
		for (const notice of notices) {
			expect(notice.background).not.toBe("rgba(0, 0, 0, 0)");
			expect(notice.right).toBeLessThanOrEqual(0.5);
			expect(notice.button).toBeLessThanOrEqual(0);
		}
		expect(notices.some((notice) => notice.text.includes("Could not copy room link."))).toBe(true);
		const error = page.getByRole("alert").filter({ hasText: "Could not save changes to Repairs." });
		expect(await error.getByRole("button", { name: "Retry" }).isVisible()).toBe(true);
	});
});

test("object search distinguishes loading, empty results and failures with retry", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "search", title: "Search room", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.route("**/api/v2/ontologies/fossantir/objectTypes?**", (route) => route.fulfill({ json: { data: [{ apiName: "pump", displayName: "Pump", primaryKey: "id", titleProperty: "name", properties: {} }] } }));
		const first = Promise.withResolvers<void>();
		const retry = Promise.withResolvers<void>();
		let attempts = 0;
		await page.route("**/api/v2/ontologies/fossantir/objects/pump?**", async (route) => {
			attempts++;
			if (attempts === 1) await first.promise;
			if (attempts === 2) return route.fulfill({ status: 503 });
			if (attempts === 3) await retry.promise;
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		const input = page.getByRole("combobox", { name: "Link an object" });
		await input.fill("pump");
		const loading = page.getByRole("status", { name: "Searching objects" });
		await loading.waitFor();
		expect(await loading.locator(".bp6-spinner").count()).toBe(1);
		first.resolve();
		await page.getByText("No matching objects", { exact: true }).waitFor();
		await input.fill("valve");
		const failure = page.getByRole("alert").filter({ hasText: "Could not search objects" });
		await failure.waitFor();
		const retryButton = failure.getByRole("button", { name: "Retry object search" });
		await retryButton.click();
		await loading.waitFor();
		expect(await failure.count()).toBe(0);
		retry.resolve();
		await page.getByText("No matching objects", { exact: true }).waitFor();
		expect(attempts).toBe(3);
	});
});

test("object and log rows show a hover and keyboard focus fill", async () => {
	await withWarRoom(async (page, origin) => {
		const room = {
			id: "rows",
			title: "Repairs",
			createdAt: "2026-01-01",
			updatedAt: "2026-01-02",
			status: "active",
			tasks: [],
			objects: [{ type: "pump", pk: "p1", title: "Pump one" }],
			log: [{ id: "l1", at: "2026-01-02T10:00:00Z", author: "u-admin", text: "Opened" }],
		};
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		const fill = (selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).backgroundColor);
		const clear = "rgba(0, 0, 0, 0)";
		for (const [tab, selector, inner] of [
			["Objects", ".gx-wr-object", ".gx-wr-object button"],
			["Log", ".gx-wr-log li", ".gx-wr-log li"],
		]) {
			await page.getByRole("button", { name: tab, exact: true }).click();
			await page.locator(selector).first().waitFor();
			await page.mouse.move(2, 2);
			await page.waitForTimeout(250);
			expect(await fill(selector)).toBe(clear);
			await page.locator(selector).first().hover();
			await page.waitForTimeout(250);
			const hovered = await fill(selector);
			expect(hovered).not.toBe(clear);
			await page.mouse.move(2, 2);
			await page.waitForTimeout(250);
			expect(await fill(selector)).toBe(clear);
			if (tab === "Objects") {
				await page.locator(inner).first().focus();
				await page.waitForTimeout(250);
				expect(await fill(selector)).toBe(hovered);
			}
		}
	});
});

test("dragging a task marks the hovered drop target and clears on drop", async () => {
	await withWarRoom(async (page, origin) => {
		const room = {
			id: "drag",
			title: "Repairs",
			createdAt: "2026-01-01",
			updatedAt: "2026-01-02",
			status: "active",
			objects: [],
			log: [],
			tasks: [
				{ id: "a", text: "Alpha", owner: "", done: false },
				{ id: "b", text: "Bravo", owner: "", done: false },
				{ id: "c", text: "Charlie", owner: "", done: false },
			],
		};
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		const row = (name: string) => page.locator("tr").filter({ hasText: name });
		await row("Charlie").waitFor();
		const data = await page.evaluateHandle(() => new DataTransfer());
		await row("Alpha").dispatchEvent("dragstart", { dataTransfer: data });
		await row("Bravo").dispatchEvent("dragover", { dataTransfer: data });
		await page.waitForFunction(() => document.querySelectorAll("tr.gx-wr-over").length === 1);
		expect(await row("Bravo").evaluate((element) => [element.classList.contains("gx-wr-over"), getComputedStyle(element.querySelector("td:nth-child(2)") as Element).boxShadow !== "none"])).toEqual([true, true]);
		expect(await row("Alpha").evaluate((element) => element.classList.contains("gx-wr-over"))).toBe(false);
		await row("Charlie").dispatchEvent("dragover", { dataTransfer: data });
		await page.waitForFunction(() => document.querySelector("tr.gx-wr-over")?.textContent?.includes("Charlie"));
		expect(await page.locator("tr.gx-wr-over").count()).toBe(1);
		await row("Charlie").dispatchEvent("drop", { dataTransfer: data });
		await row("Alpha").dispatchEvent("dragend", { dataTransfer: data });
		await page.waitForFunction(() => document.querySelectorAll("tr.gx-wr-over, tr.gx-wr-dragging").length === 0);
		expect(await page.locator("tbody tr td:nth-child(2)").allTextContents()).toEqual(["Bravo", "Charlie", "Alpha"]);
		await row("Bravo").dispatchEvent("dragstart", { dataTransfer: data });
		await row("Alpha").dispatchEvent("dragover", { dataTransfer: data });
		await page.waitForFunction(() => document.querySelectorAll("tr.gx-wr-over").length === 1);
		await row("Bravo").dispatchEvent("dragend", { dataTransfer: data });
		await page.waitForFunction(() => document.querySelectorAll("tr.gx-wr-over").length === 0);
	});
});

test("an owner-filtered empty task list offers Clear filter", async () => {
	await withWarRoom(async (page, origin) => {
		const room = {
			id: "filtered",
			title: "Repairs",
			createdAt: "2026-01-01",
			updatedAt: "2026-01-02",
			status: "active",
			objects: [],
			log: [],
			tasks: [
				{ id: "a", text: "Alpha", owner: "", done: false },
				{ id: "b", text: "Bravo", owner: "u-admin", done: false },
			],
		};
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.route("**/gotham/api/v1/rooms/filtered", (route) => route.fulfill({ json: { ...room, ...route.request().postDataJSON() } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Unassigned/ }).click();
		await page.getByRole("button", { name: "Delete Alpha" }).click();
		const empty = page.locator(".gx-wr-none").filter({ hasText: "No tasks for Unassigned" });
		await empty.waitFor();
		const clear = empty.getByRole("button", { name: "Clear filter" });
		expect(await clear.isVisible()).toBe(true);
		await clear.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("cell", { name: "Bravo", exact: true }).waitFor();
		expect(await page.getByText("No tasks", { exact: false }).count()).toBe(0);
		expect(await page.evaluate(() => document.activeElement !== document.body && !!document.activeElement?.closest(".gx-wr"))).toBe(true);
	});
});

test("clearing a populated owner chip returns keyboard focus to its surviving filter control", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "chip-focus", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "a", text: "Alpha", owner: "u-admin", done: false }, { id: "b", text: "Bravo", owner: "", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Unassigned/ }).click();
		await page.getByRole("cell", { name: "Bravo", exact: true }).waitFor();
		const clear = page.locator(".gx-wr-filter-chip").getByRole("button", { name: "Clear owner filter" });
		await clear.focus();
		await page.keyboard.press("Enter");
		await clear.waitFor({ state: "detached" });
		expect(await page.getByRole("cell", { name: "Alpha", exact: true }).isVisible()).toBe(true);
		expect(await page.getByRole("button", { name: /Owner:.*All/ }).evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.locator(".bp6-popover-content").count()).toBe(0);
		await page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Unassigned/ }).click();
		await clear.waitFor();
		await clear.click();
		await clear.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: /Owner:.*All/ }).evaluate((element) => element === document.activeElement)).toBe(false);
	});
});

test("a status-filtered empty room facet list offers Clear filter", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "only", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		const rail = page.getByRole("complementary", { name: "Facets" });
		await rail.getByRole("button", { name: /^Repairs/ }).waitFor();
		await rail.getByRole("button", { name: /^Resolved/ }).click();
		const empty = rail.locator(".gx-wr-none");
		await empty.waitFor();
		expect(await empty.textContent()).toContain("No rooms with status Resolved");
		const clear = empty.getByRole("button", { name: "Clear filter" });
		await clear.focus();
		await page.keyboard.press("Enter");
		await rail.getByRole("button", { name: /^Repairs/ }).waitFor();
		expect(await rail.locator(".gx-wr-none").count()).toBe(0);
		expect(await rail.getByRole("button", { name: /^Resolved/ }).getAttribute("aria-pressed")).toBe("false");
		expect(await page.evaluate(() => document.activeElement !== document.body && !!document.activeElement?.closest(".gx-wr-side"))).toBe(true);
	});
});

test("escape then tab leaves every toolbar popover closed with focus on its trigger", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "esc", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "a", text: "Alpha", owner: "u-admin", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		const triggers = [
			page.locator(".gx-wr-title"),
			page.locator(".gx-wr-filter").filter({ hasText: "Status:" }),
			page.locator(".gx-wr-filter").filter({ hasText: "Owner:" }),
			page.getByRole("button", { name: "Room actions" }),
		];
		for (const trigger of triggers) {
			const label = (await trigger.textContent()) || "Room actions";
			let trapped = 0;
			let stuck = 0;
			for (let attempt = 0; attempt < 20; attempt++) {
				await trigger.focus();
				await page.keyboard.press("Enter");
				await page.locator(".bp6-popover-content").first().waitFor();
				await page.keyboard.press("Escape");
				await page.keyboard.press("Tab");
				await page.waitForTimeout(60);
				if (await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))) trapped++;
				const closed = await page.waitForFunction(() => document.querySelectorAll(".bp6-popover-content").length === 0, undefined, { timeout: 2000 }).then(() => true, () => false);
				if (!closed) {
					stuck++;
					await page.keyboard.press("Escape");
					await page.mouse.click(600, 760);
					await page.waitForFunction(() => document.querySelectorAll(".bp6-popover-content").length === 0);
				}
			}
			expect({ label, trapped, stuck }).toEqual({ label, trapped: 0, stuck: 0 });
		}
	});
});

test("composing escape preserves member and task owner directory queries", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "directory-ime", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "a", text: "Alpha", owner: "", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		for (const owner of [false, true]) {
			if (owner) await page.getByRole("button", { name: "Tasks", exact: true }).click();
			await page.getByRole("button", { name: owner ? "Owner Unassigned" : "Room members", exact: true }).click();
			const input = page.locator(".gx-wr-members input");
			await input.fill("Draft query");
			for (const legacy of [false, true]) {
				await input.evaluate((element, legacy) => {
					const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy });
					if (legacy) Object.defineProperty(event, "keyCode", { value: 229 });
					element.dispatchEvent(event);
				}, legacy);
				await page.waitForTimeout(400);
				expect(await input.isVisible()).toBe(true);
				expect(await input.inputValue()).toBe("Draft query");
			}
			await page.keyboard.press("Escape");
			await page.keyboard.press("Escape");
			await input.waitFor({ state: "detached" });
		}
	});
});

test("members, task owner and object popovers close on escape then tab", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "esc2", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [{ type: "pump", pk: "p1", title: "Pump one" }], log: [], tasks: [{ id: "a", text: "Alpha", owner: "u-admin", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		const cases: [string, () => Promise<void>][] = [
			["members", async () => { await page.getByRole("button", { name: "Room members" }).focus(); }],
			["taskOwner", async () => { await page.getByRole("button", { name: "Tasks", exact: true }).click(); await page.locator(".gx-wr-table tbody tr").first().getByRole("button", { name: /^Owner / }).focus(); }],
			["objectMenu", async () => { await page.getByRole("button", { name: "Objects", exact: true }).click(); await page.getByRole("button", { name: "Open Pump one" }).focus(); }],
		];
		for (const [name, open] of cases) {
			let trapped = 0;
			let stuck = 0;
			for (let i = 0; i < 20; i++) {
				await open();
				await page.keyboard.press("Enter");
				await page.locator(".bp6-popover-content").first().waitFor();
				await page.keyboard.press("Escape");
				await page.keyboard.press("Tab");
				await page.waitForTimeout(60);
				if (await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))) trapped++;
				const closed = await page.waitForFunction(() => document.querySelectorAll(".bp6-popover-content").length === 0, undefined, { timeout: 2000 }).then(() => true, () => false);
				if (!closed) {
					stuck++;
					await page.keyboard.press("Escape");
					await page.mouse.click(600, 760);
					await page.waitForFunction(() => document.querySelectorAll(".bp6-popover-content").length === 0).catch(() => undefined);
				}
			}
			expect({ name, trapped, stuck }).toEqual({ name, trapped: 0, stuck: 0 });
		}
	});
});

test("row context menus close on escape then tab and keep focus on the row", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "ctx", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [{ type: "pump", pk: "p1", title: "Pump one" }], log: [{ id: "l1", at: "2026-01-02T10:00:00Z", author: "u-admin", text: "Opened" }], tasks: [{ id: "a", text: "Alpha", owner: "u-admin", done: false }] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		const cases: [string, () => Promise<import("playwright").Locator>][] = [
			["facet", async () => page.getByRole("complementary", { name: "Facets" }).getByRole("button", { name: /^Repairs/ })],
			["task", async () => { await page.getByRole("button", { name: "Tasks", exact: true }).click(); return page.getByRole("cell", { name: "Alpha", exact: true }); }],
			["log", async () => { await page.getByRole("button", { name: "Log", exact: true }).click(); return page.locator(".gx-wr-log li").first(); }],
			["object", async () => { await page.getByRole("button", { name: "Objects", exact: true }).click(); return page.locator(".gx-wr-object").first(); }],
		];
		for (const [name, get] of cases) {
			const target = await get();
			let trapped = 0;
			let stuck = 0;
			for (let i = 0; i < 15; i++) {
				await target.click({ button: "right" });
				await page.locator(".bp6-menu").first().waitFor();
				await page.keyboard.press("Escape");
				await page.keyboard.press("Tab");
				await page.waitForTimeout(60);
				if (await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))) trapped++;
				const closed = await page.waitForFunction(() => document.querySelectorAll(".bp6-menu").length === 0, undefined, { timeout: 2000 }).then(() => true, () => false);
				if (!closed) {
					stuck++;
					await page.keyboard.press("Escape");
					await page.mouse.click(1200, 790);
					await page.waitForFunction(() => document.querySelectorAll(".bp6-menu").length === 0).catch(() => undefined);
				}
			}
			expect({ name, trapped, stuck }).toEqual({ name, trapped: 0, stuck: 0 });
		}
	});
});

test("closing the new room and rename dialogs returns focus to the menu trigger", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "dlg", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		const actions = page.getByRole("button", { name: "Room actions" });
		const focused = () => actions.evaluate((element) => element === document.activeElement);
		for (const item of ["Rename room"]) {
			await actions.focus();
			await page.keyboard.press("Enter");
			await page.getByRole("menuitem", { name: item }).click();
			const dialog = page.getByRole("dialog", { name: item });
			await dialog.waitFor();
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "detached" });
			await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Room actions", undefined, { timeout: 4000 });
			expect(await focused()).toBe(true);
		}
		await actions.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Rename room" }).click();
		const rename = page.getByRole("dialog", { name: "Rename room" });
		await rename.waitFor();
		const other = page.getByRole("button", { name: "Tasks", exact: true });
		await page.keyboard.press("Escape");
		await rename.waitFor({ state: "detached" });
		await other.focus();
		await page.waitForTimeout(700);
		expect(await other.evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

test("log and object rows take keyboard focus and open their menu from the keyboard", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "rowkb", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [{ type: "pump", pk: "p1", title: "Pump one" }], log: [{ id: "l1", at: "2026-01-02T10:00:00Z", author: "u-admin", text: "Opened" }], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		for (const [tab, selector, item] of [
			["Log", ".gx-wr-log li", "Copy text"],
			["Objects", ".gx-wr-object", "Open in Gaia"],
		]) {
			const viewButton = page.locator(".gx-wr-tabs").getByRole("button", { name: tab, exact: true });
			await viewButton.click();
			const row = page.locator(selector).first();
			await row.waitFor();
			expect(await row.getAttribute("tabindex")).toBe("0");
			let reached = false;
			if (tab === "Objects") await page.getByRole("button", { name: "All in Graph" }).focus();
			else await page.getByRole("textbox", { name: "Log an update" }).focus();
			for (let step = 0; step < 4 && !reached; step++) {
				await page.keyboard.press("Tab");
				reached = await row.evaluate((element) => element === document.activeElement);
			}
			expect(reached).toBe(true);
			expect(await row.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).outlineStyle !== "none")).toBe(true);
			let trapped = 0;
			let stuck = 0;
			for (let attempt = 0; attempt < 10; attempt++) {
				await row.focus();
				await page.keyboard.press("Shift+F10");
				await page.getByRole("menuitem", { name: item }).waitFor();
				await page.keyboard.press("Escape");
				await page.keyboard.press("Tab");
				await page.waitForTimeout(60);
				if (await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))) trapped++;
				const closed = await page.waitForFunction(() => document.querySelectorAll(".bp6-menu").length === 0, undefined, { timeout: 2000 }).then(() => true, () => false);
				if (!closed) {
					stuck++;
					await page.keyboard.press("Escape");
					await page.mouse.click(1200, 790);
				}
			}
			expect({ tab, trapped, stuck }).toEqual({ tab, trapped: 0, stuck: 0 });
			await row.focus();
			await page.keyboard.press("ContextMenu");
			await page.getByRole("menuitem", { name: item }).waitFor();
			await page.keyboard.press("Escape");
		}
	});
});

test("canceling the delete room alert from room actions returns focus to the trigger", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "del-focus", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		const actions = page.getByRole("button", { name: "Room actions" });
		await actions.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Delete room" }).click();
		const alert = page.getByRole("alertdialog");
		await alert.waitFor();
		await page.keyboard.press("Escape");
		await alert.waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Room actions", undefined, { timeout: 2000 });
		expect(await actions.evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

test("composing escape preserves new and rename room dialogs and their drafts", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "ime-escape", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		for (const name of ["New room", "Rename room"]) {
			if (name === "New room") await page.locator(".gx-wr-title").click();
			else await page.getByRole("button", { name: "Room actions" }).click();
			await page.getByRole("menuitem", { name, exact: true }).click();
			const dialog = page.getByRole("dialog", { name, exact: true });
			const input = dialog.getByRole("textbox", { name: "Room title" });
			await input.fill("Uncommitted draft");
			for (const legacy of [false, true]) {
				await input.evaluate((element, legacy) => {
					const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy });
					if (legacy) Object.defineProperty(event, "keyCode", { value: 229 });
						element.dispatchEvent(event);
				}, legacy);
				await page.waitForTimeout(400);
				expect(await dialog.isVisible()).toBe(true);
				expect(await input.inputValue()).toBe("Uncommitted draft");
			}
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "detached" });
		}
	});
});

test("ime composition enter does not submit new room, rename room or inline task rename", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "ime", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [{ id: "a", text: "Alpha", owner: "u-admin", done: false }] };
		let posts = 0;
		let puts = 0;
		await page.route("**/gotham/api/v1/rooms", async (route) => {
			if (route.request().method() === "POST") posts++;
			return route.fulfill({ json: { data: [room] } });
		});
		await page.route("**/gotham/api/v1/rooms/ime", async (route) => {
			if (route.request().method() === "PUT") puts++;
			return route.fulfill({ json: room });
		});
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		await page.locator(".gx-wr-title").click();
		await page.getByRole("menuitem", { name: "New room" }).click();
		const newInput = page.getByRole("dialog", { name: "New room" }).getByRole("textbox", { name: "Room title" });
		await newInput.fill("Draft room");
		await newInput.evaluate((el) => {
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
			const legacy = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
			Object.defineProperty(legacy, "keyCode", { value: 229 });
			el.dispatchEvent(legacy);
		});
		expect(await page.getByRole("dialog", { name: "New room" }).isVisible()).toBe(true);
		expect(posts).toBe(0);
		await page.keyboard.press("Escape");
		await page.getByRole("dialog", { name: "New room" }).waitFor({ state: "detached" });

		await page.getByRole("button", { name: "Room actions" }).click();
		await page.getByRole("menuitem", { name: "Rename room" }).click();
		const renameInput = page.getByRole("dialog", { name: "Rename room" }).getByRole("textbox", { name: "Room title" });
		await renameInput.fill("Renamed draft");
		await renameInput.evaluate((el) => {
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
			const legacy = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
			Object.defineProperty(legacy, "keyCode", { value: 229 });
			el.dispatchEvent(legacy);
		});
		expect(await page.getByRole("dialog", { name: "Rename room" }).isVisible()).toBe(true);
		expect(await page.locator(".gx-wr-title").textContent()).toBe("Repairs");
		await page.keyboard.press("Escape");
		await page.getByRole("dialog", { name: "Rename room" }).waitFor({ state: "detached" });

		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await page.getByRole("cell", { name: "Alpha", exact: true }).dblclick();
		const taskInput = page.getByRole("textbox", { name: "Rename Alpha" });
		await taskInput.fill("Alpha draft");
		await taskInput.evaluate((el) => {
			el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
			const legacy = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
			Object.defineProperty(legacy, "keyCode", { value: 229 });
			el.dispatchEvent(legacy);
		});
		expect(await taskInput.isVisible()).toBe(true);
		expect(puts).toBe(0);
	});
});

test("browser popstate syncs the active room and dismisses transient dialogs", async () => {
	await withWarRoom(async (page, origin) => {
		const first = { id: "r1", title: "Alpha room", createdAt: "2026-01-01", updatedAt: "2026-01-03", status: "active", objects: [], log: [], tasks: [] };
		const second = { id: "r2", title: "Bravo room", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "monitoring", objects: [], log: [], tasks: [] };
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [first, second] } }));
		await page.route("**/gotham/api/v1/rooms/r1", (route) => route.fulfill({ json: first }));
		await page.route("**/gotham/api/v1/rooms/r2", (route) => route.fulfill({ json: second }));
		await page.goto(`${origin}/workspace/operation?room=r1`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		expect(await page.locator(".gx-wr-title").textContent()).toBe("Alpha room");
		await page.locator(".gx-wr-title").click();
		await page.getByRole("menuitem", { name: "New room" }).click();
		await page.getByRole("dialog", { name: "New room" }).waitFor();
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/operation?room=r2");
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("dialog", { name: "New room" }).waitFor({ state: "detached" });
		expect(await page.locator(".gx-wr-title").textContent()).toBe("Bravo room");
	});
});


test("icon-only buttons show a delayed tooltip on hover but not on keyboard focus", async () => {
	await withWarRoom(async (page, origin) => {
		const room = {
			id: "tips",
			title: "Repairs",
			createdAt: "2026-01-01",
			updatedAt: "2026-01-02",
			status: "active",
			objects: [],
			log: [],
			tasks: [{ id: "a", text: "Alpha", owner: "", done: false }],
		};
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("heading", { name: "Room summary" }).waitFor();
		const tooltip = page.locator(".bp6-tooltip");
		const actions = page.getByRole("button", { name: "Room actions" });
		await actions.focus();
		await page.waitForTimeout(600);
		expect(await tooltip.count()).toBe(0);
		await actions.hover();
		await tooltip.filter({ hasText: "Room actions" }).waitFor({ timeout: 10000 });
		expect(await tooltip.locator(".bp6-popover-content").evaluate((el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)")).toBe(true);
		await page.getByRole("button", { name: "Collapse facets" }).hover();
		await tooltip.filter({ hasText: "Collapse facets" }).waitFor({ timeout: 10000 });
		expect(await tooltip.evaluate((el) => getComputedStyle(el.closest(".bp6-popover") ?? el).pointerEvents)).toBe("none");
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		for (const name of ["Complete Alpha", "Delete Alpha"]) {
			await page.getByRole("button", { name }).hover();
			await tooltip.filter({ hasText: name }).waitFor({ timeout: 10000 });
		}
		await page.getByRole("button", { name: "Delete Alpha" }).click();
		await page.getByRole("cell", { name: "Alpha", exact: true }).waitFor({ state: "detached" });
		await page.mouse.move(0, 0);
		await tooltip.waitFor({ state: "detached", timeout: 10000 });
	});
});

test("a dropped object that cannot be loaded reports a warning and links nothing", async () => {
	await withWarRoom(async (page, origin) => {
		const room = { id: "drop-fail", title: "Repairs", createdAt: "2026-01-01", updatedAt: "2026-01-02", status: "active", objects: [], log: [], tasks: [] };
		const puts: unknown[] = [];
		await page.route("**/gotham/api/v1/rooms", (route) => route.fulfill({ json: { data: [room] } }));
		await page.route("**/gotham/api/v1/rooms/drop-fail", (route) => {
			puts.push(route.request().postDataJSON());
			return route.fulfill({ json: { ...room, ...route.request().postDataJSON() } });
		});
		await page.route("**/api/v2/ontologies/*/objects/Supplier/gone", (route) => route.fulfill({ status: 404, json: { errorCode: "NOT_FOUND" } }));
		await page.goto(`${origin}/workspace/operation`);
		await page.getByRole("button", { name: "Objects", exact: true }).click();
		const pane = page.getByRole("region", { name: "Linked objects" });
		await pane.waitFor();
		await pane.evaluate((region) => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", `${location.origin}/workspace/dossier?object=Supplier/gone`);
			region.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
		});
		const notice = page.locator(".gx-wr-notice").filter({ hasText: "Could not link the dropped object" });
		await notice.waitFor({ timeout: 10000 });
		expect(await notice.evaluate((el) => el.classList.contains("bp6-intent-warning"))).toBe(true);
		expect(puts.length).toBe(0);
		await notice.getByRole("button", { name: "Dismiss notice" }).click();
		await notice.waitFor({ state: "detached" });
	});
});
