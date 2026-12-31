import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright";

let output: string;
const origin = "http://localhost:8963";

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "gotham-video-flows-"));
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-video-flows.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
});

afterAll(async () => {
	await rm(output, { recursive: true, force: true });
});

const video = async (visit: (page: Page, writes: Record<string, unknown>[]) => Promise<void>, options: { unsaved?: boolean; holdCreate?: Promise<void>; holdUpdate?: Promise<void>; createdClipId?: string; failCreate?: boolean; failFirstCreate?: boolean; failUpdate?: boolean; emptyClipList?: boolean; clipTitle?: string; sourceTitle?: string } = {}) => {
	const browser = await chromium.launch();
	const writes: Record<string, unknown>[] = [];
	let createAttempts = 0;
	const clip = { id: "clip-one", title: options.clipTitle ?? "Apron review", sourceId: "feed-airport", start: 0, end: 120, annotations: [{ id: "note-one", t: 35, text: "Service vehicle", status: "Unvalidated" }] };
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname === "/workspace/fmv-player") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await Bun.file(resolve(output, "gotham-video-flows.js")).text() });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await Bun.file(resolve(output, "gotham-video-flows.css")).text()}` });
			if (url.pathname.includes("/objects/airports"))
				return route.fulfill({
					json: {
						data: [
							{ __apiName: "airports", __primaryKey: "airport", name: options.sourceTitle ?? "Harbor airport", latitude: 51, longitude: 0 },
							{ __apiName: "airports", __primaryKey: "north", name: "Northfield airport", latitude: 52, longitude: 1 },
						],
					},
				});
			if (url.pathname.includes("/objects/")) return route.fulfill({ json: { data: [] } });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "reader", displayName: "Reader" } });
			if (url.pathname === "/gotham/api/v1/clips" && route.request().method() === "GET") {
				return route.fulfill({ json: { data: options.emptyClipList ? [] : [clip, { id: "clip-two", title: "North apron check", sourceId: "feed-north", start: 10, end: 90, annotations: [{ id: "note-two", t: 20, text: "Fuel tanker", status: "Validated" }] }] } });
			}
			if (url.pathname === "/gotham/api/v1/clips" && route.request().method() === "POST") {
				const body = route.request().postDataJSON();
				writes.push({ method: "POST", ...body });
				await options.holdCreate;
				createAttempts++;
				if (options.failCreate || (options.failFirstCreate && createAttempts === 1)) return route.fulfill({ status: 503, json: { error: "Offline" } });
				if (options.createdClipId) return route.fulfill({ json: { ...clip, ...body, id: options.createdClipId } });
				Object.assign(clip, body);
				return route.fulfill({ json: clip });
			}
			if (url.pathname === "/gotham/api/v1/clips/loading-other-clip") {
				await new Promise(() => {});
			}
			if (url.pathname === "/gotham/api/v1/clips/clip-one") {
				if (route.request().method() === "PUT") {
					const body = route.request().postDataJSON();
					writes.push(body);
					await options.holdUpdate;
					if (options.failUpdate) return route.fulfill({ status: 503, json: { error: "Offline" } });
					Object.assign(clip, body);
				}
				return route.fulfill({ json: clip });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto(`${origin}/workspace/fmv-player${options.unsaved ? "" : "?clip=clip-one"}`);
		await page.getByRole("slider", { name: "Timeline" }).waitFor();
		if (!options.unsaved) await page.getByRole("button", { name: "Observation: Service vehicle" }).waitFor();
		await visit(page, writes);
	} finally {
		await browser.close();
	}
};

const time = async (page: Page) => Number(await page.getByRole("slider").getAttribute("aria-valuenow"));
const timeAt = async (page: Page, expected: number) => {
	await page.waitForFunction((value) => Number(document.querySelector("[role=slider]")?.getAttribute("aria-valuenow")) === value, expected, { timeout: 10_000 }).catch(() => undefined);
	return time(page);
};

test("long source names do not push the picker outside the toolbar", async () => {
	await video(async (page) => {
		for (const width of [640, 1154, 1920]) {
			await page.setViewportSize({ width, height: 720 });
			const bar = await page.locator(".gx-vd-panel-bar").boundingBox();
			const picker = await page.locator(".gx-vd-select").boundingBox();
			if (!bar || !picker) throw new Error("Missing source picker");
			expect(picker.x + picker.width).toBeLessThanOrEqual(bar.x + bar.width);
			expect(picker.width).toBeGreaterThan(30);
		}
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport apron camera/ }).click();
		expect(await time(page)).toBe(0);
	}, { sourceTitle: "Harbor international airport with a very long civilian observation camera name" });
});

test("long clip titles leave the close control inside the tagging bar", async () => {
	const clipTitle = "Morning apron inspection and service vehicle observations ".repeat(8).trim();
	await video(async (page) => {
		const title = page.getByText(clipTitle, { exact: true });
		const close = page.getByRole("button", { name: "Close clip" });
		for (const width of [640, 1154, 1920]) {
			await page.setViewportSize({ width, height: 720 });
			const [bar, label, button] = await Promise.all([page.locator(".gx-vd-context").boundingBox(), title.boundingBox(), close.boundingBox()]);
			if (!bar || !label || !button) throw new Error("Missing clip controls");
			expect(label.x + label.width).toBeLessThanOrEqual(button.x);
			expect(button.x + button.width).toBeLessThanOrEqual(bar.x + bar.width);
		}
		await close.click();
		await close.waitFor({ state: "detached" });
	}, { clipTitle });
});

test("source switching clears an unsubmitted observation draft", async () => {
	await video(async (page, writes) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Draft for the old source");
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport apron camera/ }).click();
		expect(await input.inputValue()).toBe("");
		await input.press("Enter");
		expect(writes).toEqual([]);
		expect(new URL(page.url()).searchParams.has("clip")).toBe(false);
	});
});

test("source switching clears active clip and loads the new source's saved clips", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: "Play", exact: true }).click();
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("button", { name: "Harbor airport apron camera", exact: true }).click();
		await page.getByRole("menuitem", { name: /Northfield airport apron camera/ }).click();
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
		expect(await page.getByRole("button", { name: "Mark in", exact: true }).count()).toBe(1);
		expect(await page.getByRole("button", { name: "Close clip", exact: true }).count()).toBe(0);
		expect(await time(page)).toBe(0);
		await page.getByRole("button", { name: /North apron check/ }).click();
		await page.getByRole("button", { name: "Observation: Fuel tanker" }).waitFor();
		expect(await time(page)).toBe(10);
		expect(new URL(page.url()).searchParams.get("clip")).toBe("clip-two");
	});
});

test("history without a clip returns to the source and invalidates the old selection", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(await page.getByRole("button", { name: "Close clip", exact: true }).count()).toBe(0);
		expect(await page.locator(".gx-vd-marker").count()).toBe(0);
		expect(await time(page)).toBe(0);
		await page.getByRole("button", { name: "Mark in", exact: true }).waitFor();
	});
});

test("history navigation saves a focused dirty observation before closing its clip", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		await page.locator(".gx-vd-note-text").fill("Apron vehicle inspected");
		const saved = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/gotham/api/v1/clips/clip-one");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await saved;
		await page.getByRole("button", { name: "Close clip", exact: true }).waitFor({ state: "hidden" });
		expect(writes.some((write) => (write.annotations as { text: string }[] | undefined)?.some((note) => note.text === "Apron vehicle inspected"))).toBe(true);
	});
});

test("history to a loading clip saves the focused observation to the original clip", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		await page.locator(".gx-vd-note-text").fill("Inspection before navigation");
		const saved = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/gotham/api/v1/clips/clip-one");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player?clip=loading-other-clip");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await saved;
		expect(writes.some((write) => (write.annotations as { text: string }[] | undefined)?.some((note) => note.text === "Inspection before navigation"))).toBe(true);
		expect(new URL(page.url()).searchParams.get("clip")).toBe("loading-other-clip");
	});
});

test("returning from a pending clip preserves the source draft and playhead", async () => {
	await video(async (page) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await input.fill("Apron draft");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player?clip=loading-other-clip");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByLabel("Loading clip", { exact: true }).waitFor();
		await page.goBack();
		await input.waitFor();
		expect(await input.inputValue()).toBe("Apron draft");
		expect(await time(page)).toBe(15);
	}, { unsaved: true });
});

test("a new fragment keeps an in-progress clip range", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player#timeline");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(await page.getByRole("button", { name: "Mark out", exact: true }).count()).toBe(1);
		expect(await time(page)).toBe(15);
	}, { unsaved: true });
});

test("same-source history leaves an unsubmitted tag and playhead untouched", async () => {
	await video(async (page, writes) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await input.fill("Apron draft");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player#timeline");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(await input.inputValue()).toBe("Apron draft");
		expect(await time(page)).toBe(15);
		expect(writes).toEqual([]);
	}, { unsaved: true });
});

test("same-clip history leaves a focused observation edit untouched", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		const editor = page.locator(".gx-vd-note-text");
		await editor.fill("Inspection draft");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player?clip=clip-one&view=timeline");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		expect(await editor.inputValue()).toBe("Inspection draft");
		expect(await editor.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(writes).toEqual([]);
	});
});

test("browser Back saves a focused dirty observation before returning to the source", async () => {
	await video(async (page, writes) => {
		await page.evaluate(() => {
			history.replaceState({}, "", "/workspace/fmv-player");
			history.pushState({}, "", "/workspace/fmv-player?clip=clip-one");
		});
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		await page.locator(".gx-vd-note-text").fill("Gate inspection completed");
		const saved = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/gotham/api/v1/clips/clip-one");
		await page.goBack();
		await saved;
		await page.getByRole("button", { name: "Close clip", exact: true }).waitFor({ state: "hidden" });
		expect(writes.some((write) => (write.annotations as { text: string }[] | undefined)?.some((note) => note.text === "Gate inspection completed"))).toBe(true);
	});
});

test("transport start, skip and step controls seek by their labeled intervals", async () => {
	await video(async (page) => {
		const slider = page.getByRole("slider");
		await slider.focus();
		await page.keyboard.press("PageUp");
		expect(await time(page)).toBe(15);
		await page.getByRole("button", { name: "Forward one second" }).click();
		expect(await time(page)).toBe(16);
		await page.getByRole("button", { name: "Forward 15 seconds" }).click();
		expect(await time(page)).toBe(31);
		await page.getByRole("button", { name: "Back one second" }).click();
		expect(await time(page)).toBe(30);
		await page.getByRole("button", { name: "Back 15 seconds" }).click();
		expect(await time(page)).toBe(15);
		await page.getByRole("button", { name: "Go to start" }).click();
		expect(await time(page)).toBe(0);
	});
});

test("timeline keyboard seeking clamps and does not trigger global shortcuts", async () => {
	await video(async (page) => {
		const slider = page.getByRole("slider");
		await slider.focus();
		await page.keyboard.press("ArrowRight");
		expect(await time(page)).toBe(1);
		await page.keyboard.press("PageUp");
		expect(await time(page)).toBe(16);
		await page.keyboard.press("End");
		expect(await time(page)).toBe(120);
		await page.keyboard.press("ArrowRight");
		expect(await time(page)).toBe(120);
		await page.keyboard.press("Home");
		expect(await time(page)).toBe(0);
		expect(await slider.getAttribute("aria-valuetext")).toBe("14:00:00 Z");
	});
});

test("global shortcuts do not interfere with focused shell links or selects", async () => {
	await video(async (page) => {
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/workspace/compass";
			link.textContent = "Compass";
			const select = document.createElement("select");
			select.innerHTML = "<option>First</option><option>Second</option>";
			document.body.append(link, select);
		});
		await page.getByRole("link", { name: "Compass" }).focus();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Space");
		expect(await time(page)).toBe(0);
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
		await page.locator("select").focus();
		await page.keyboard.press("ArrowRight");
		expect(await time(page)).toBe(0);
	});
});

test("timeline drags seek but right-click and unpressed hover do not", async () => {
	await video(async (page) => {
		const box = await page.getByRole("slider").boundingBox();
		if (!box) throw new Error("Missing timeline");
		await page.mouse.click(box.x + box.width / 2, box.y + box.height - 5, { button: "right" });
		expect(await timeAt(page, 0)).toBe(0);
		await page.mouse.move(box.x + box.width / 2, box.y + box.height - 5);
		expect(await timeAt(page, 0)).toBe(0);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.75, box.y + box.height - 5);
		expect(await timeAt(page, 90)).toBe(90);
		await page.mouse.move(box.x - 10, box.y - 10);
		expect(await timeAt(page, 0)).toBe(0);
		await page.mouse.move(box.x + box.width - 1, box.y - 10);
		expect(await timeAt(page, 120)).toBe(120);
		await page.mouse.up();
		await page.mouse.move(box.x + box.width / 2, box.y + box.height - 5);
		expect(await timeAt(page, 120)).toBe(120);
	});
});

test("collapsing an observation does not rewind the timeline", async () => {
	await video(async (page) => {
		const card = page.getByRole("button", { name: /Service vehicle Observation/ });
		await card.press("Enter");
		expect(await card.getAttribute("aria-expanded")).toBe("true");
		expect(await time(page)).toBe(35);
		await page.getByRole("slider", { name: "Timeline" }).press("PageUp");
		expect(await time(page)).toBe(50);
		await card.press("Enter");
		expect(await card.getAttribute("aria-expanded")).toBe("false");
		expect(await time(page)).toBe(50);
	});
});

test("markers select observations and transport buttons keep native Space activation", async () => {
	await video(async (page) => {
		const marker = page.getByRole("button", { name: "Observation: Service vehicle" });
		await marker.focus();
		await page.keyboard.press("Enter");
		expect(await time(page)).toBe(35);
		expect(await marker.getAttribute("aria-pressed")).toBe("true");
		await page.getByRole("button", { name: "Go to start" }).focus();
		await page.keyboard.press("Space");
		expect(await time(page)).toBe(0);
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
		await page.locator("body").click({ position: { x: 0, y: 0 } });
		await page.keyboard.press("Control+i");
		expect(await page.getByRole("button", { name: "Mark in", exact: true }).count()).toBe(1);
	});
});

test("a delayed cut cannot replace navigation to a saved clip that is still loading", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player?clip=loading-other-clip");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		const response = page.waitForResponse((result) => result.request().method() === "POST" && result.url().endsWith("/clips"));
		release();
		await response;
		await page.waitForTimeout(100);
		expect(new URL(page.url()).searchParams.get("clip")).toBe("loading-other-clip");
	}, { holdCreate });
});

test("a delayed cut cannot replace a clip after navigating away and back", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player?clip=loading-other-clip");
			dispatchEvent(new PopStateEvent("popstate"));
			history.pushState({}, "", "/workspace/fmv-player?clip=clip-one");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		release();
		await created;
		await page.locator(".gx-vd-other").filter({ hasText: "Harbor airport apron camera 00:00" }).waitFor();
		expect(await page.locator(".gx-vd-context-title").textContent()).toBe("Apron review");
		expect(new URL(page.url()).searchParams.get("clip")).toBe("clip-one");
	}, { holdCreate, createdClipId: "clip-cut" });
});

test("a delayed clip cut cannot reopen a clip after the source was closed", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		const posted = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/clips"));
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await posted;
		await page.getByRole("button", { name: "Close clip", exact: true }).click();
		const response = page.waitForResponse((result) => result.request().method() === "POST" && result.url().endsWith("/clips"));
		release();
		await response;
		await page.waitForTimeout(50);
		expect(new URL(page.url()).searchParams.has("clip")).toBe(false);
		expect(await page.getByRole("button", { name: "Close clip", exact: true }).count()).toBe(0);
		expect(await time(page)).toBe(0);
	}, { holdCreate });
});

test.each(["edit", "tag"] as const)("a delayed cut leaves an unfinished observation %s in the original clip", async (mode) => {
	await video(async (page, writes) => {
		const slider = page.getByRole("slider");
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await slider.press("PageUp");
		const cut = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/gotham/api/v1/clips");
		let release!: () => void;
		const pending = new Promise<void>((resolve) => { release = resolve; });
		await page.route("**/gotham/api/v1/clips", async (route) => {
			await pending;
			await route.fulfill({ json: { ...route.request().postDataJSON(), id: "clip-cut", title: "Apron excerpt" } });
		});
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await cut;
		if (mode === "edit") await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		const editor = mode === "edit" ? page.locator(".gx-vd-note-text") : page.getByPlaceholder(/^Tag observation/);
		await editor.fill("Service vehicle parked");
		release();
		await page.getByText("Apron excerpt", { exact: true }).waitFor();
		expect(new URL(page.url()).searchParams.get("clip")).toBe("clip-one");
		expect(await editor.count()).toBe(1);
		expect(await editor.inputValue()).toBe("Service vehicle parked");
		const write = page.waitForRequest((request) => request.method() === "PUT" && new URL(request.url()).pathname.endsWith("/clip-one"));
		await editor.press("Enter");
		expect((await write).postDataJSON().annotations.at(-1).text).toBe("Service vehicle parked");
		expect(writes.filter((entry) => entry.method === "POST")).toEqual([]);
	});
});

test("observations added while cutting stay selected and save to the original clip", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Baggage vehicle");
		await input.press("Enter");
		await page.getByRole("button", { name: "Observation: Baggage vehicle" }).waitFor();
		release();
		await page.waitForTimeout(100);
		expect(await page.getByRole("button", { name: "Observation: Baggage vehicle" }).count()).toBe(1);
		expect(((writes.find((write) => write.method !== "POST")?.annotations ?? []) as { text: string }[]).map((note) => note.text)).toEqual(["Service vehicle", "Baggage vehicle"]);
	}, { holdCreate });
});

test("failed clip creation reports the failure instead of silently discarding it", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.getByText("Could not save clip", { exact: true }).waitFor();
		expect(await page.getByRole("button", { name: "Mark in", exact: true }).count()).toBe(1);
	}, { failCreate: true });
});

test("mark in and mark out normalize reversed ranges and retain included observations", async () => {
	await video(async (page, writes) => {
		const slider = page.getByRole("slider");
		await slider.focus();
		await page.keyboard.press("End");
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await slider.focus();
		await page.keyboard.press("Home");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.waitForFunction(() => document.querySelector(".gx-vd-saved")?.textContent?.startsWith("Saved"));
		const cut = writes.find((write) => write.method === "POST");
		expect(cut?.start).toBe(0);
		expect(cut?.end).toBe(120);
		expect(((cut?.annotations ?? []) as { text: string }[]).map((note) => note.text)).toEqual(["Service vehicle"]);
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Cancel clip", exact: true }).click();
		expect(await page.getByRole("button", { name: "Mark in", exact: true }).count()).toBe(1);
	});
});

test("fractional mark out includes an observation at the rounded endpoint", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		const slider = page.getByRole("slider");
		const bounds = await slider.boundingBox();
		if (!bounds) throw new Error("Missing timeline bounds");
		await page.mouse.click(bounds.x + bounds.width * 15.06 / 120, bounds.y + bounds.height / 2);
		await page.getByPlaceholder(/^Tag observation/).fill("Apron inspection");
		const saved = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/gotham/api/v1/clips/clip-one");
		await page.getByRole("button", { name: "Add observation" }).click();
		await saved;
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await created;
		const cut = writes.find((write) => write.method === "POST");
		expect(cut?.end).toBe(15.1);
		expect(((cut?.annotations ?? []) as { text: string; t: number }[]).find((note) => note.text === "Apron inspection")?.t).toBe(15.1);
	});
});

test("same-tick tag and mark out include the new observation in the cut", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByPlaceholder(/^Tag observation/).fill("Baggage cart arrived");
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		await page.evaluate(() => {
			const add = document.querySelector<HTMLButtonElement>('button[aria-label="Add observation"]');
			const out = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "Mark out");
			if (!add || !out) throw new Error("Missing tagging controls");
			add.click();
			out.click();
		});
		await created;
		const cut = writes.find((write) => write.method === "POST");
		expect(((cut?.annotations ?? []) as { text: string }[]).map((note) => note.text)).toEqual(["Baggage cart arrived"]);
	});
});

test("rapid first observations stay in one clip while its creation is pending", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page, writes) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Vehicle arrived");
		await input.press("Enter");
		await page.getByRole("button", { name: "Observation: Vehicle arrived" }).waitFor();
		await input.fill("Vehicle parked");
		await input.press("Enter");
		await page.getByRole("button", { name: "Observation: Vehicle parked" }).waitFor();
		expect(writes.filter((write) => write.method === "POST")).toHaveLength(1);
		release();
		await page.waitForURL(/clip=clip-one/);
		expect(writes.filter((write) => write.method === "POST")).toHaveLength(1);
		expect(((writes.at(-1)?.annotations ?? []) as { text: string }[]).map((note) => note.text)).toEqual(["Vehicle arrived", "Vehicle parked"]);
		expect(await page.locator(".gx-vd-marker").count()).toBe(2);
	}, { unsaved: true, holdCreate });
});

test("a failed first tag remains retryable after switching away and back", async () => {
	await video(async (page) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Apron check");
		await input.press("Enter");
		await page.getByText("Could not save", { exact: true }).waitFor();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Harbor airport/ }).click();
		await page.getByRole("button", { name: "Observation: Apron check" }).waitFor();
		expect(await page.getByText("Could not save", { exact: true }).count()).toBe(1);
	}, { unsaved: true, failCreate: true });
});

test("source card keeps failed observations available until they are saved", async () => {
	await video(async (page) => {
		await page.getByPlaceholder(/^Tag observation/).fill("Apron check");
		await page.getByPlaceholder(/^Tag observation/).press("Enter");
		await page.getByText("Could not save", { exact: true }).waitFor();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		expect(new URL(page.url()).pathname).toBe("/workspace/fmv-player");
		await page.getByRole("button", { name: "Observation: Apron check" }).waitFor();
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save clip", exact: true }).click();
		await page.getByRole("button", { name: "Close clip", exact: true }).waitFor();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		expect(new URL(page.url()).pathname).toBe("/workspace/dossier");
	}, { unsaved: true, failFirstCreate: true, emptyClipList: true });
});

test("background save completion clears the source navigation warning", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByPlaceholder(/^Tag observation/).fill("Apron check");
		await page.getByPlaceholder(/^Tag observation/).press("Enter");
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		release();
		await created;
		await page.waitForFunction(() => !Array.from(document.querySelectorAll(".gx-vd-saved")).some((element) => element.textContent === "Save changes before opening the source."));
		expect(await page.getByText("Save changes before opening the source.").count()).toBe(0);
	}, { unsaved: true, holdCreate, emptyClipList: true });
});

test("discarding a note edit clears a source warning after background save completes", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByPlaceholder(/^Tag observation/).fill("Apron check");
		await page.getByPlaceholder(/^Tag observation/).press("Enter");
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.getByRole("button", { name: /North apron check/ }).click();
		await page.getByRole("button", { name: "Observation: Fuel tanker" }).click();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		const editor = page.locator(".gx-vd-note-text");
		await editor.fill("Draft edit");
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		release();
		await created;
		await editor.press("Escape");
		expect(await page.getByText("Save changes before opening the source.").count()).toBe(0);
	}, { unsaved: true, holdCreate });
});

test("a selected save does not hide a source warning while another tag is unsent", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Apron check");
		await input.press("Enter");
		await input.fill("Unsent note");
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		release();
		await created;
		await page.getByRole("button", { name: "Close clip", exact: true }).waitFor();
		expect(await page.getByText("Save changes before opening the source.").count()).toBe(1);
	}, { unsaved: true, holdCreate, emptyClipList: true });
});

test("a later annotation save does not hide a failed clip cut", async () => {
	let releaseCreate!: () => void;
	let releaseUpdate!: () => void;
	const holdCreate = new Promise<void>((resolve) => { releaseCreate = resolve; });
	const holdUpdate = new Promise<void>((resolve) => { releaseUpdate = resolve; });
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.getByPlaceholder(/^Tag observation/).fill("Apron check");
		await page.getByPlaceholder(/^Tag observation/).press("Enter");
		const updated = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/gotham/api/v1/clips/clip-one");
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		releaseCreate();
		await page.getByRole("alert").getByText("Could not save clip").waitFor();
		releaseUpdate();
		await updated;
		await page.getByRole("button", { name: "Observation: Apron check" }).waitFor();
		expect(await page.getByRole("alert").getByText("Could not save clip").count()).toBe(1);
	}, { holdCreate, holdUpdate, failCreate: true });
});

test("a failed background clip cut reports its failure", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		release();
		await page.getByRole("alert").getByText("Could not save clip").waitFor();
		expect(new URL(page.url()).pathname).toBe("/workspace/fmv-player");
	}, { holdCreate, failCreate: true });
});

test("background clip cut completion clears the source navigation warning", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		release();
		await created;
		await page.waitForFunction(() => !Array.from(document.querySelectorAll(".gx-vd-saved")).some((element) => element.textContent === "Save changes before opening the source."));
		expect(await page.getByText("Save changes before opening the source.").count()).toBe(0);
	}, { holdCreate });
});

test("source navigation waits for a pending clip cut", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		expect(new URL(page.url()).pathname).toBe("/workspace/fmv-player");
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		release();
		await page.getByText(/^Saved /).waitFor();
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		expect(new URL(page.url()).pathname).toBe("/workspace/dossier");
	}, { holdCreate });
});

test("discarding an unsubmitted tag clears the source navigation warning", async () => {
	await video(async (page) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Apron draft");
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		await page.getByRole("alert").getByText("Save changes before opening the source.").waitFor();
		await input.focus();
		await input.press("Escape");
		expect(await page.getByText("Save changes before opening the source.").count()).toBe(0);
		await page.locator(".gx-vd-source:not(.gx-vd-other)").click();
		expect(new URL(page.url()).pathname).toBe("/workspace/dossier");
	}, { unsaved: true, emptyClipList: true });
});

test("failed observation drafts warn before browser unload even after switching sources", async () => {
	await video(async (page) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Apron check");
		await input.press("Enter");
		await page.getByText("Could not save", { exact: true }).waitFor();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		const blocked = await page.evaluate(() => {
			const event = new Event("beforeunload", { cancelable: true });
			return !dispatchEvent(event);
		});
		expect(blocked).toBe(true);
	}, { unsaved: true, failCreate: true });
});

test("browser reload offers to keep a failed observation draft", async () => {
	await video(async (page) => {
		await page.getByPlaceholder(/^Tag observation/).fill("Apron check");
		await page.getByPlaceholder(/^Tag observation/).press("Enter");
		await page.getByText("Could not save", { exact: true }).waitFor();
		const dialog = page.waitForEvent("dialog");
		const reload = page.evaluate(() => { location.reload(); }).catch(() => undefined);
		const warning = await dialog;
		expect(warning.type()).toBe("beforeunload");
		await warning.dismiss();
		await reload;
		await page.getByRole("button", { name: "Observation: Apron check" }).waitFor();
	}, { unsaved: true, failCreate: true });
});

test("a pending clip cut warns before unload until its create completes", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		const blocked = () => page.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })));
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("slider").focus();
		await page.keyboard.press("PageUp");
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		expect(await blocked()).toBe(true);
		release();
		await page.getByText(/^Saved /).waitFor();
		expect(await blocked()).toBe(false);
	}, { holdCreate });
});

test("unchanged whitespace in an observation does not cause an unload warning after blur", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		const editor = page.locator(".gx-vd-note-text");
		await editor.fill("Service vehicle ");
		await editor.press("Tab");
		expect(await editor.inputValue()).toBe("Service vehicle");
		expect(await page.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(false);
	});
});

test("unload warning clears after a pending annotation saves", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		const blocked = () => page.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })));
		expect(await blocked()).toBe(false);
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Apron check");
		expect(await blocked()).toBe(true);
		await input.press("Enter");
		expect(await blocked()).toBe(true);
		release();
		await page.getByRole("button", { name: "Close clip", exact: true }).waitFor();
		expect(await blocked()).toBe(false);
	}, { unsaved: true, holdCreate, emptyClipList: true });
});

test("a recovered first tag can be retried through save clip", async () => {
	await video(async (page, writes) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Apron check");
		await input.press("Enter");
		await page.getByText("Could not save", { exact: true }).waitFor();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Harbor airport/ }).click();
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save clip", exact: true }).click();
		await page.getByRole("button", { name: "Close clip", exact: true }).waitFor();
		expect(writes.filter((write) => write.method === "POST")).toHaveLength(2);
		expect((writes.at(-1)?.annotations as { text: string }[]).map((note) => note.text)).toEqual(["Apron check"]);
	}, { unsaved: true, failFirstCreate: true, emptyClipList: true });
});

test("a completed background create does not leave saving visible after history returns", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Vehicle arrived");
		const created = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		await input.press("Enter");
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player?clip=loading-other-clip");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		release();
		await created;
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/fmv-player");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: /Harbor airport apron camera/ }).last().waitFor();
		expect(await page.getByText("Saving…", { exact: true }).count()).toBe(0);
	}, { unsaved: true, holdCreate, emptyClipList: true });
});

test("a failed source draft restores its saved clip identity", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Vehicle arrived");
		await input.press("Enter");
		await input.fill("Vehicle parked");
		await input.press("Enter");
		release();
		await page.getByText("Could not save", { exact: true }).waitFor();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Harbor airport/ }).click();
		expect(await page.locator(".gx-vd-context-title").textContent()).toBe("Harbor airport apron camera");
		expect(await page.getByRole("button", { name: "Close clip", exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "Close clip", exact: true }).click();
		expect(await page.locator(".gx-vd-context-title").textContent()).toBe("New clip");
		expect(new URL(page.url()).searchParams.has("clip")).toBe(false);
		await page.locator(".gx-vd-other").click();
		await page.getByRole("button", { name: "Observation: Vehicle parked" }).waitFor();
		expect(await page.getByText("Could not save", { exact: true }).count()).toBe(1);
	}, { unsaved: true, holdCreate, failUpdate: true, emptyClipList: true });
});

test("a failed queued tag keeps the created clip and draft reachable after switching sources", async () => {
	let release!: () => void;
	const holdCreate = new Promise<void>((resolve) => { release = resolve; });
	await video(async (page) => {
		await page.getByLabel("Loading saved clips").waitFor({ state: "hidden" });
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Vehicle arrived");
		await input.press("Enter");
		await input.fill("Vehicle parked");
		await input.press("Enter");
		release();
		await page.getByText("Could not save", { exact: true }).waitFor();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Northfield airport/ }).click();
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Harbor airport/ }).click();
		await page.getByRole("button", { name: "Close clip", exact: true }).waitFor();
		await page.getByRole("button", { name: "Observation: Vehicle parked" }).waitFor();
		expect(await page.getByText("Could not save", { exact: true }).count()).toBe(1);
	}, { unsaved: true, holdCreate, failUpdate: true, emptyClipList: true });
});

test("observation edits and QC choices persist through the clip write", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		const text = page.locator(".gx-vd-note-text");
		await text.fill("Service vehicle parked");
		await text.press("Tab");
		await page.waitForFunction(() => document.querySelector(".gx-vd-note-head strong")?.textContent === "Service vehicle parked");
		expect(((writes.at(-1)?.annotations ?? []) as { text: string }[])[0]?.text).toBe("Service vehicle parked");
		await page.getByRole("button", { name: "Unvalidated", exact: true }).click();
		await page.getByRole("menuitem", { name: "Validated", exact: true }).click();
		await page.getByRole("button", { name: "Validated", exact: true }).waitFor();
		expect(((writes.at(-1)?.annotations ?? []) as { status: string }[])[0]?.status).toBe("Validated");
	});
});

test("clearing an observation note restores the saved text without writing blank content", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		const text = page.locator(".gx-vd-note-text");
		await text.fill("");
		await text.press("Tab");
		expect(await text.inputValue()).toBe("Service vehicle");
		expect(writes).toEqual([]);
	});
});

test("tag and delete in one tick retain the newly added observation", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		await page.getByPlaceholder(/^Tag observation/).fill("New service vehicle");
		await page.evaluate(() => {
			const add = document.querySelector<HTMLButtonElement>('button[aria-label="Add observation"]');
			const remove = document.querySelector<HTMLButtonElement>('button[aria-label="Delete observation"]');
			if (!add || !remove) throw new Error("Missing tagging controls");
			add.click();
			remove.click();
		});
		await page.getByRole("button", { name: "Observation: New service vehicle" }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-vd-saved")?.textContent?.startsWith("Saved"));
		expect(((writes.at(-1)?.annotations ?? []) as { text: string }[]).map((note) => note.text)).toEqual(["New service vehicle"]);
	});
});

test("object links, unlink and deletion update the saved observation", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		await page.getByRole("button", { name: "Link to object" }).click();
		await page.getByRole("menuitem", { name: "Harbor airport" }).click();
		await page.getByRole("button", { name: "Linked to Harbor airport" }).waitFor();
		expect(((writes.at(-1)?.annotations ?? []) as { object?: string }[])[0]?.object).toBe("airports/airport");
		await page.getByRole("button", { name: "Linked to Harbor airport" }).click();
		await page.getByRole("menuitem", { name: "Unlink" }).click();
		await page.getByRole("button", { name: "Link to object" }).waitFor();
		expect(((writes.at(-1)?.annotations ?? []) as { object?: string }[])[0]?.object).toBeUndefined();
		await page.getByRole("button", { name: "Delete observation" }).click();
		await page.getByRole("button", { name: "Observation: Service vehicle" }).waitFor({ state: "detached" });
		expect(writes.at(-1)?.annotations).toEqual([]);
	});
});

test("canvas playback toggles and the timeline ends at its duration", async () => {
	await video(async (page) => {
		const canvas = page.locator(".gx-vd-player canvas");
		await canvas.click();
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		await canvas.click();
		await page.getByRole("button", { name: "Play", exact: true }).waitFor();
		const slider = page.getByRole("slider");
		await slider.focus();
		await page.keyboard.press("End");
		await page.keyboard.press("ArrowLeft");
		expect(await time(page)).toBe(119);
		await page.getByRole("button", { name: "Play", exact: true }).click();
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		await page.getByRole("button", { name: "Play", exact: true }).waitFor();
		expect(await time(page)).toBe(120);
		expect(await slider.getAttribute("aria-valuetext")).toBe("14:02:00 Z");
	});
});

test("actions save clip and full screen invoke their targets", async () => {
	await video(async (page, writes) => {
		await page.evaluate(() => {
			(window as unknown as { fullscreenTarget?: string }).fullscreenTarget = undefined;
			HTMLElement.prototype.requestFullscreen = function () {
				(window as unknown as { fullscreenTarget?: string }).fullscreenTarget = this.className;
				return Promise.resolve();
			};
		});
		await page.getByRole("button", { name: "Full screen" }).click();
		expect(await page.evaluate(() => (window as unknown as { fullscreenTarget?: string }).fullscreenTarget)).toBe("gx-vd-player");
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save clip", exact: true }).click();
		await page.waitForFunction(() => document.querySelector(".gx-vd-saved")?.textContent?.startsWith("Saved"));
		expect(((writes.at(-1)?.annotations ?? []) as { text: string }[]).map((note) => note.text)).toEqual(["Service vehicle"]);
	});
});

test("full screen denial reports failure and remains retryable", async () => {
	await video(async (page) => {
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.evaluate(() => {
			HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error("Full screen denied"));
		});
		await page.getByRole("button", { name: "Full screen" }).click();
		await page.getByText("Could not enter full screen", { exact: true }).waitFor({ timeout: 3000 });
		expect(errors).toEqual([]);
		await page.evaluate(() => {
			HTMLElement.prototype.requestFullscreen = () => Promise.resolve();
		});
		await page.getByRole("button", { name: "Full screen" }).click();
		expect(await page.getByText("Could not enter full screen", { exact: true }).count()).toBe(0);
	});
});

test("tagging menus use arrow navigation and skip disabled object actions", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save clip", exact: true }).focus();
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Mark in", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Save clip", exact: true }).waitFor({ state: "hidden" });
		await page.locator(".gx-vd-select").click();
		await page.getByRole("menuitem", { name: /Harbor airport apron camera/ }).focus();
		await page.keyboard.press("End");
		expect(await page.getByRole("menuitem", { name: /Northfield airport apron camera/ }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: /Northfield airport apron camera/ }).waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		await page.getByRole("button", { name: "Unvalidated", exact: true }).click();
		await page.getByRole("menuitem", { name: "Unvalidated", exact: true }).focus();
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Validated", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Validated", exact: true }).waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Link to object", exact: true }).click();
		await page.getByRole("menuitem", { name: "Harbor airport", exact: true }).focus();
		await page.keyboard.press("End");
		expect(await page.getByRole("menuitem", { name: "Northfield airport", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Harbor airport", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

test("speed menu arrow keys traverse choices and Home and End reach its boundaries", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: /^1x$/ }).first().click();
		const half = page.getByRole("menuitem", { name: "0.5x", exact: true });
		await half.focus();
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "1x", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		expect(await page.getByRole("menuitem", { name: "4x", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		expect(await half.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await page.getByRole("menuitem", { name: "4x", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
	});
});

test("speed choice changes playback rate and pause stops the clock", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: /^1x$/ }).first().click();
		await page.getByRole("menuitem", { name: "4x", exact: true }).click();
		await page.getByRole("button", { name: "Play", exact: true }).click();
		await page.waitForFunction(() => Number(document.querySelector("[role=slider]")?.getAttribute("aria-valuenow")) >= 2);
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		await page.getByRole("button", { name: "Play", exact: true }).waitFor();
		let stopped = await time(page);
		for (let settled = 0; settled < 3; ) {
			await page.waitForTimeout(100);
			const next = await time(page);
			settled = next === stopped ? settled + 1 : 0;
			stopped = next;
		}
		await page.waitForTimeout(300);
		expect(await time(page)).toBe(stopped);
		expect(stopped).toBeGreaterThanOrEqual(2);
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
	});
}, 900_000);

test("play restarts an ended source from each playback control", async () => {
	await video(async (page) => {
		const slider = page.getByRole("slider", { name: "Timeline" });
		const play = page.getByRole("button", { name: "Play", exact: true });
		const pause = page.getByRole("button", { name: "Pause", exact: true });
		for (const control of ["transport", "canvas", "shortcut"]) {
			await slider.press("End");
			expect(await time(page)).toBe(120);
			if (control === "transport") await play.click();
			if (control === "canvas") await page.locator(".gx-vd-player canvas").click();
			if (control === "shortcut") {
				await slider.blur();
				await page.keyboard.press("Space");
			}
			await pause.waitFor({ timeout: 4000 });
			await pause.click();
			expect(await time(page)).toBeLessThan(120);
		}
	});
});

test("holding the playback shortcut toggles only on a fresh press", async () => {
	await video(async (page) => {
		await page.keyboard.down("Space");
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		await page.keyboard.down("Space");
		await page.keyboard.up("Space");
		expect(await page.getByRole("button", { name: "Pause", exact: true }).count()).toBe(1);
		await page.keyboard.press("Space");
		expect(await page.getByRole("button", { name: "Play", exact: true }).count()).toBe(1);
	});
});

test("holding the mark shortcut does not cut until the next press", async () => {
	await video(async (page, writes) => {
		await page.keyboard.down("i");
		await page.getByRole("button", { name: "Mark out", exact: true }).waitFor();
		await page.keyboard.press("ArrowRight");
		expect(await time(page)).toBe(15);
		await page.keyboard.down("i");
		await page.keyboard.up("i");
		expect(await page.getByRole("button", { name: "Mark out", exact: true }).count()).toBe(1);
		expect(writes).toEqual([]);
		const cut = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/clips");
		await page.keyboard.press("i");
		await cut;
		expect(writes).toHaveLength(1);
		expect(writes[0]).toMatchObject({ start: 0, end: 15 });
	});
});

test("escape cancels a pending mark in without creating a clip", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("button", { name: "Mark out", exact: true }).waitFor();
		expect(await page.locator(".gx-vd-range-pending").count()).toBe(1);
		await page.locator(".gx-vd-player canvas").evaluate((el) => (el as HTMLElement).blur());
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Mark in", exact: true }).waitFor();
		expect(await page.locator(".gx-vd-range-pending").count()).toBe(0);
		expect(writes.filter((write) => write.method === "POST").length).toBe(0);
	});
});

test("escape cancels a pending mark in while timeline slider is focused", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("button", { name: "Mark out", exact: true }).waitFor();
		const timeline = page.getByRole("slider", { name: "Timeline" });
		await timeline.click({ position: { x: 300, y: 8 } });
		expect(await timeline.evaluate((element) => document.activeElement === element)).toBe(true);
		const playhead = await time(page);
		for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
			await timeline.dispatchEvent("keydown", { key: "Escape", bubbles: true, ...composition });
			expect(await page.locator(".gx-vd-range-pending").count()).toBe(1);
		}
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Mark in", exact: true }).waitFor();
		expect(await page.locator(".gx-vd-range-pending").count()).toBe(0);
		expect(await time(page)).toBe(playhead);
		expect(await timeline.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(writes.filter((write) => write.method === "POST").length).toBe(0);
	});
});

test("composition keys do not submit or discard observation text", async () => {
	await video(async (page, writes) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Apron candidate");
		const composition = [{ isComposing: true }, { isComposing: false, keyCode: 229 }];
		for (const event of composition) {
			for (const key of ["Enter", "Escape"]) {
				await input.dispatchEvent("keydown", { key, ...event, bubbles: true });
				expect(await input.inputValue()).toBe("Apron candidate");
			}
		}
		expect(writes).toEqual([]);
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		const note = page.locator("textarea");
		await note.fill("Updated vehicle candidate");
		await note.focus();
		for (const event of composition) {
			for (const key of ["Enter", "Escape"]) {
				await note.dispatchEvent("keydown", { key, ...event, bubbles: true });
				expect(await note.inputValue()).toBe("Updated vehicle candidate");
				expect(await note.evaluate((element) => document.activeElement === element)).toBe(true);
			}
		}
		expect(writes).toEqual([]);
		await note.press("Enter");
		await page.waitForFunction(() => document.querySelector(".gx-vd-note-head")?.textContent?.includes("Updated vehicle candidate"));
		expect(writes.at(-1)?.annotations).toMatchObject([{ text: "Updated vehicle candidate" }]);
	});
});

test("enter commits an observation note and escape reverts it", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Observation: Service vehicle" }).click();
		const text = page.locator(".gx-vd-note-text");
		await text.fill("Apron inspection");
		await text.press("Escape");
		expect(await text.inputValue()).toBe("Service vehicle");
		expect(writes).toEqual([]);
		await text.fill("Baggage cart");
		await text.press("Enter");
		await page.getByRole("button", { name: "Observation: Baggage cart" }).waitFor();
		expect(((writes.at(-1)?.annotations ?? []) as { text: string }[]).map((note) => note.text)).toEqual(["Baggage cart"]);
	});
});

test("escape clears an unsubmitted tag without adding an observation", async () => {
	await video(async (page, writes) => {
		const input = page.getByPlaceholder(/^Tag observation/);
		await input.fill("Fuel truck");
		await input.press("Escape");
		expect(await input.inputValue()).toBe("");
		expect(await page.getByRole("button", { name: "Observation: Fuel truck" }).count()).toBe(0);
		expect(writes).toEqual([]);
	});
});

test("adding an observation reopens a collapsed observations list", async () => {
	await video(async (page, writes) => {
		const disclosure = page.locator(".gx-vd-count-toggle");
		await disclosure.click();
		expect(await disclosure.getAttribute("aria-expanded")).toBe("false");
		await page.getByPlaceholder(/^Tag observation/).fill("Apron inspection complete");
		await page.getByPlaceholder(/^Tag observation/).press("Enter");
		expect(await disclosure.getAttribute("aria-expanded")).toBe("true");
		expect(await page.locator(".gx-vd-note-head").filter({ hasText: "Apron inspection complete" }).count()).toBe(1);
		expect(await page.locator(".gx-vd-note-text").inputValue()).toBe("Apron inspection complete");
		expect(writes.at(-1)?.annotations).toHaveLength(2);
	});
});

test("the linked observations header collapses the cards and a marker reopens them", async () => {
	await video(async (page) => {
		const header = page.getByRole("button", { name: /linked observation/ });
		expect(await header.getAttribute("aria-expanded")).toBe("true");
		expect(await page.locator(".gx-vd-note").count()).toBe(1);
		await header.click();
		expect(await header.getAttribute("aria-expanded")).toBe("false");
		expect(await page.locator(".gx-vd-note").count()).toBe(0);
		expect(await page.locator(".gx-vd-marker").count()).toBe(1);
		await page.locator(".gx-vd-marker").click();
		expect(await header.getAttribute("aria-expanded")).toBe("true");
		expect(await page.locator(".gx-vd-note").count()).toBe(1);
		expect(await time(page)).toBe(35);
	});
});

test("escape closes an open menu first and only a later escape cancels the pending mark in", async () => {
	await video(async (page) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: /^Mark out/ }).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: /^Mark out/ }).waitFor({ state: "detached" });
		expect(await page.locator(".gx-vd-range-pending").count()).toBe(1);
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Mark in", exact: true }).first().waitFor();
		expect(await page.locator(".gx-vd-range-pending").count()).toBe(0);
	});
});

test("marking out at the marked in time explains why no clip was created", async () => {
	await video(async (page, writes) => {
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		await page.getByRole("button", { name: "Mark out", exact: true }).click();
		await page.getByText("Clip is too short", { exact: true }).waitFor();
		expect(writes.length).toBe(0);
		expect(await page.getByRole("button", { name: "Mark in", exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "Mark in", exact: true }).click();
		expect(await page.getByText("Clip is too short", { exact: true }).count()).toBe(0);
	});
});
