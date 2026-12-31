import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { chromium, type Page } from "playwright";
import { login, startServer } from "../../server/test/auth-server";

const desktop = { width: 1280, height: 900 };
const reduced = { width: 640, height: 480 };
const title = "Airport inspection map";
const position = { lon: 5.5, lat: 50.5 };
const airport = "FWA1";
const timeout = 20_000;
const region = (page: Page) => page.getByRole("region", { name: "Follow Along", exact: true });
const button = (page: Page, name: string) => region(page).getByRole("button", { name, exact: true });
const canvas = (page: Page) => page.locator("canvas.maplibregl-canvas");
const marker = (page: Page) => page.locator("circle.gx-annotation-point");
const remoteCursor = (page: Page) => page.locator("g.gx-follow-cursor");
const remoteSelection = (page: Page) => page.locator("output.gx-follow-selection");

const bounds = async (target: ReturnType<Page["locator"]>) => {
	const rect = await target.boundingBox({ timeout });
	if (!rect) throw new Error(`No bounding box for ${target}`);
	return rect;
};

const expectText = async (target: ReturnType<Page["locator"]>, text: string) => {
	await target.filter({ hasText: text }).waitFor({ timeout });
	expect(await target.innerText()).toContain(text);
};

const waitForInitialMarkerOffset = (page: Page) => page.waitForFunction(() => {
	const point = document.querySelector("circle.gx-annotation-point")?.getBoundingClientRect();
	const map = document.querySelector("canvas.maplibregl-canvas")?.getBoundingClientRect();
	return point && map && point.x + point.width / 2 - map.x - map.width / 2 > 15 && point.y + point.height / 2 - map.y - map.height / 2 < -15;
}, undefined, {timeout: 90_000});

const waitForMarkerOffset = (page: Page, offset: { x: number; y: number }) =>
	page.waitForFunction(({ x, y }) => {
		const point = document.querySelector("circle.gx-annotation-point")?.getBoundingClientRect();
		const map = document.querySelector("canvas.maplibregl-canvas")?.getBoundingClientRect();
		return point && map && Math.abs(point.x + point.width / 2 - map.x - map.width / 2 - x) < 4 && Math.abs(point.y + point.height / 2 - map.y - map.height / 2 - y) < 4;
	}, offset, { timeout });

const dropDatabase = async (databaseUrl: string) => {
	const url = new URL(databaseUrl);
	const name = url.pathname.slice(1);
	url.pathname = "/postgres";
	const sql = new SQL(url.href, { max: 1 });
	try {
		await sql`drop database if exists ${sql(name)} with (force)`;
	} finally {
		await sql.close();
	}
};

test("mounted Gaia follows another user's camera, selection and cursor on a shared map", async () => {
	const scratch = await mkdtemp(join(tmpdir(), "gaia-follow-browser-"));
	let server: Awaited<ReturnType<typeof startServer>> | undefined;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		server = await startServer(`gaia_follow_browser_${process.pid}_${Date.now()}`, {
			FOSSANTIR_PRODUCT: "gotham",
			FOSSANTIR_DEMO_DATA: "1",
			FOSSANTIR_ADMIN_USERNAME: "leader",
			FOSSANTIR_ADMIN_PASSWORD: "leader password 1",
			FOSSANTIR_DATA_DIR: scratch,
			FOSSANTIR_GOTHAM_STATE: join(scratch, "gotham"),
		});
		const { origin } = server;
		const signIn = async (username: string, password: string) => {
			const result = await login(origin, username, password);
			expect(result.response.ok).toBe(true);
			return result.cookie;
		};
		const leaderCookie = await signIn("leader", "leader password 1");
		const api = async <T>(path: string, body?: unknown, cookie = leaderCookie): Promise<T> => {
			const response = await fetch(`${origin}${path}`, {
				method: body === undefined ? "GET" : "POST",
				headers: { cookie, origin, "content-type": "application/json" },
				body: body === undefined ? undefined : JSON.stringify(body),
			});
			if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`);
			return response.json();
		};
		const viewer = await api<{ id: string }>("/fossantir/api/admin/users", {
			username: "viewer", displayName: "Field Viewer", password: "viewer password 1",
		});
		const viewerCookie = await signIn("viewer", "viewer password 1");
		const { displayName } = await api<{ displayName: string }>("/gotham/api/users/me");
		const created = await api<{ validation: { result: string } }>("/api/v2/ontologies/fossantir/actions/create-airports/apply", {
			parameters: { code: airport, city: "Field inspection airport", ...position },
		});
		expect(created.validation.result).toBe("VALID");
		const object = await api<{ city: string }>(`/api/v2/ontologies/fossantir/objects/airports/${airport}`);
		const map = await api<{ id: string }>("/gotham/api/v1/maps", {
			title,
			view: { lon: 5, lat: 50, zoom: 6 },
			layers: [{ type: "airports", visible: true }],
			annotations: [{ id: "reference", kind: "point", coords: [[position.lon, position.lat]], label: "Reference point", color: "#4c90f0" }],
		});
		await api(`/compass/api/roles/v2/${map.id}`, {
			grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: viewer.id } } }],
		});
		expect(await api(`/gotham/api/v1/maps/${map.id}`, undefined, viewerCookie)).toMatchObject({ title });

		const bundle = await fetch(`${origin}/gotham/assets/app.js`, { headers: { cookie: leaderCookie } });
		expect(bundle.ok).toBe(true);
		expect((await bundle.arrayBuffer()).byteLength).toBeGreaterThan(100_000);
		const chromiumBrowser = await chromium.launch();
		browser = chromiumBrowser;
		const errors: string[] = [];
		const sessionRequests: string[] = [];
		const traceStart = performance.now();
		const open = async (cookie: string) => {
			const context = await chromiumBrowser.newContext({ viewport: desktop, reducedMotion: "reduce" });
			await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
			await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
			const page = await context.newPage();
			page.setDefaultTimeout(timeout);
			page.on("pageerror", (error) => errors.push(error.message));
			const recordSessionRequest = (url: string, result: string) => {
				const path = new URL(url).pathname;
				if (path !== "/gotham/api/gaia/follow-along" && !path.startsWith("/gotham/api/gaia/follow-along/")) return;
				sessionRequests.push(`${cookie === leaderCookie ? "leader" : "viewer"} ${path.split("/").at(-1)} ${result} at +${Math.round(performance.now() - traceStart)}ms`);
				if (sessionRequests.length > 24) sessionRequests.shift();
			};
			page.on("response", response => recordSessionRequest(response.url(), String(response.status())));
			page.on("requestfailed", request => recordSessionRequest(request.url(), request.failure()?.errorText ?? "request failed"));
			await page.goto(`${origin}/workspace/gaiaHomeApp?map=${encodeURIComponent(map.id)}&mode=map`, { waitUntil: "domcontentloaded", timeout: 90_000 });
			try {
				await canvas(page).waitFor({ timeout: 90_000 });
			} catch (cause) {
				throw new Error(`Gaia did not mount: ${page.url()} — ${await page.title()}; ${errors.join("; ")}`, { cause });
			}
			await marker(page).waitFor({ timeout: 90_000 });
			return page;
		};
		const leader = await open(leaderCookie);
		const follower = await open(viewerCookie);
		await waitForInitialMarkerOffset(follower);
		await button(leader, "Start Follow Along").click();
		await expectText(region(leader).getByRole("status"), "Leading");
		const code = await region(leader).getByRole("textbox", { name: "Share session code" }).inputValue();
		expect(code).not.toBe("");
		await region(follower).getByRole("textbox", { name: "Session code", exact: true }).fill(code);
		await button(follower, "Join").click();
		try {
			await expectText(region(follower).getByRole("status"), `Following ${displayName}`);
		} catch (cause) {
			throw new Error(`Follow Along did not join: ${sessionRequests.join(", ")}; page errors: ${errors.join("; ")}`, { cause });
		}
		const following = follower.locator('.gx-gaia[data-following="true"]');
		await following.waitFor({ timeout });
		expect(await follower.locator(".gx-map-area").evaluate((element) => {
			const edge = getComputedStyle(element, "::after");
			return { following: element.closest(".gx-gaia")?.getAttribute("data-following"), pointerEvents: edge.pointerEvents, borderWidth: edge.borderTopWidth, borderColor: edge.borderTopColor, alert: document.querySelector(".gaia-follow [role=alert]")?.textContent ?? null };
		}), `Session responses: ${sessionRequests.join(", ")}`).toEqual({ following: "true", pointerEvents: "none", borderWidth: "3px", borderColor: "rgb(66, 132, 230)", alert: null });
		await follower.getByRole("complementary", { name: "Map layers" }).waitFor({ state: "detached", timeout });
		await follower.getByRole("navigation", { name: "Map panels" }).waitFor({ state: "detached", timeout });
		await follower.getByRole("button", { name: "Zoom in", exact: true }).waitFor({ state: "detached", timeout });
		await follower.locator(".gx-map-gl[inert]").waitFor({ timeout });

		const scale = await leader.locator(".gx-scale").innerText();
		await leader.getByRole("navigation", { name: "Map panels" }).getByRole("button", { name: "Object list", exact: true }).click();
		await leader.getByRole("complementary", { name: "Object list" }).getByRole("button", { name: object.city, exact: true }).click();
		await expectText(remoteSelection(follower), object.city);
		await leader.getByRole("button", { name: "Zoom to selection", exact: true }).click();
		const centered = { x: 0, y: 0 };
		await waitForMarkerOffset(leader, centered);
		await waitForMarkerOffset(follower, centered);
		const zoomed = await leader.locator(".gx-scale").innerText();
		expect(zoomed).not.toBe(scale);
		const leaderMap = await bounds(canvas(leader));
		const moveCursor = async () => {
			const map = await bounds(canvas(leader));
			await leader.mouse.move(map.x + map.width / 2 - 75, map.y + map.height / 2 + 25);
		};
		await moveCursor();
		await follower.waitForFunction(({ width, height }) => {
			const cursor = document.querySelector<SVGGElement>("g.gx-follow-cursor");
			const map = document.querySelector("canvas.maplibregl-canvas");
			const transform = cursor?.transform.baseVal.getItem(0).matrix;
			if (!map || !transform) return false;
			const scale = Math.min(map.clientWidth / width, map.clientHeight / height);
			return Math.abs(transform.e - (map.clientWidth / 2 - 75 * scale)) < 4 && Math.abs(transform.f - (map.clientHeight / 2 + 25 * scale)) < 4;
		}, leaderMap, { timeout }).catch(async cause => {
			const describe = (page: Page) => page.evaluate(() => {
				const cursor = document.querySelector("g.gx-follow-cursor");
				const canvas = document.querySelector("canvas.maplibregl-canvas");
				return { following: document.querySelector(".gx-gaia")?.getAttribute("data-following"), status: document.querySelector(".gaia-follow output")?.textContent, alert: document.querySelector(".gaia-follow [role=alert]")?.textContent, coordinate: document.querySelector(".gx-status")?.textContent, cursor: cursor?.getAttribute("transform"), lon: cursor?.getAttribute("data-lon"), lat: cursor?.getAttribute("data-lat"), size: canvas ? [canvas.clientWidth, canvas.clientHeight] : undefined };
			});
			throw new Error(`Cursor sync failed: ${JSON.stringify(await Promise.all([describe(leader), describe(follower)]))}; session responses: ${sessionRequests.join(", ")}`, { cause });
		});
		await remoteCursor(follower).waitFor({ timeout });
		await expectText(remoteCursor(follower).locator(".gx-follow-cursor-label"), displayName);
		const longitude = await remoteCursor(follower).getAttribute("data-lon");
		const latitude = await remoteCursor(follower).getAttribute("data-lat");
		expect(longitude).not.toBeNull();
		expect(latitude).not.toBeNull();
		expect(Number(longitude)).toBeLessThan(position.lon);
		expect(Number(longitude)).toBeGreaterThan(position.lon - 1);
		expect(Number(latitude)).toBeLessThan(position.lat);
		expect(Number(latitude)).toBeGreaterThan(position.lat - 1);

		await follower.setViewportSize(reduced);
		await waitForMarkerOffset(follower, centered);
		await follower.waitForFunction(({ width, height }) => {
			const cursor = document.querySelector<SVGGElement>("g.gx-follow-cursor");
			const map = document.querySelector("canvas.maplibregl-canvas");
			const transform = cursor?.transform.baseVal.getItem(0).matrix;
			if (!map || !transform) return false;
			const scale = Math.min(map.clientWidth / width, map.clientHeight / height);
			return scale < 1 && Math.abs(transform.e - (map.clientWidth / 2 - 75 * scale)) < 4 && Math.abs(transform.f - (map.clientHeight / 2 + 25 * scale)) < 4;
		}, leaderMap, { timeout });
		await expectText(region(follower).getByRole("status"), `Following ${displayName}`);
		await expectText(remoteSelection(follower), object.city);
		const narrow = { width: 320, height: 568 };
		await follower.setViewportSize(narrow);
		await waitForMarkerOffset(follower, centered);
		const leave = button(follower, "Leave Follow Along");
		expect(await leave.evaluate((element) => element.closest("[inert]") === null)).toBe(true);
		const leaveBox = await bounds(leave);
		expect(leaveBox.x).toBeGreaterThanOrEqual(0);
		expect(leaveBox.y).toBeGreaterThanOrEqual(0);
		expect(leaveBox.x + leaveBox.width).toBeLessThanOrEqual(narrow.width);
		expect(leaveBox.y + leaveBox.height).toBeLessThanOrEqual(narrow.height);
		await follower.emulateMedia({ forcedColors: "active" });
		expect(await region(follower).evaluate((element) => {
			const style = getComputedStyle(element);
			return style.borderTopStyle !== "none" && Number.parseFloat(style.borderTopWidth) >= 1;
		})).toBe(true);
		expect(await leave.evaluate((element) => {
			const style = getComputedStyle(element);
			return style.borderTopStyle !== "none" && Number.parseFloat(style.borderTopWidth) >= 1;
		})).toBe(true);
		await leave.focus();
		expect(await leave.evaluate((element) => element === document.activeElement)).toBe(true);
		await follower.keyboard.press("Enter");
		await following.waitFor({ state: "detached", timeout });
		await remoteCursor(follower).waitFor({ state: "detached", timeout });
		await remoteSelection(follower).waitFor({ state: "detached", timeout });
		await follower.locator(".gx-map-gl[inert]").waitFor({ state: "detached", timeout });
		await region(follower).getByRole("button", { name: "Start Follow Along", exact: true }).locator(":scope:focus").waitFor({ timeout });
		await expectText(region(leader).getByRole("status"), "Leading");

		await follower.emulateMedia({ forcedColors: "none" });
		await follower.setViewportSize(desktop);
		await region(follower).getByRole("textbox", { name: "Session code", exact: true }).fill(code);
		const [rejoined] = await Promise.all([
			follower.waitForResponse(response => response.url() === `${origin}/gotham/api/gaia/follow-along/${code}/join` && response.request().method() === "POST"),
			button(follower, "Join").click(),
		]);
		expect(rejoined.ok()).toBe(true);
		const { participantId } = await rejoined.json();
		await expectText(region(follower).getByRole("status"), `Following ${displayName}`);
		const recipient = region(leader).getByRole("combobox", { name: "Hand off to", exact: true });
		await recipient.selectOption({ value: participantId, label: "Field Viewer" });
		await button(leader, "Hand off").click();
		await expectText(region(follower).getByRole("status"), "Leading");
		await expectText(region(leader).getByRole("status"), "Following Field Viewer");
		expect(errors).toEqual([]);
	} finally {
		try {
			await browser?.close();
		} finally {
			try {
				if (server) {
					await server.stop();
					await dropDatabase(server.pg);
				}
			} finally {
				await rm(scratch, { recursive: true, force: true });
			}
		}
	}
}, 600_000);
