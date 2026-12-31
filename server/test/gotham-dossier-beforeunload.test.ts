import { beforeAll, expect, test } from "bun:test";
import { chromium, type Dialog, type Frame, type Page } from "playwright";

const home = "/workspace/dossier";
const report = `${home}?dossier=report`;
let script: string;

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	script = await build.outputs[0].text();
});

const fixture = async (page: Page, readonly = false) => {
	const state = { mode: "fail" as "fail" | "hold" | "save", writes: [] as { id: string; patch: Record<string, unknown> }[], held: [] as (() => Promise<void>)[] };
	page.setDefaultTimeout(15_000);
	const documents: Record<string, Record<string, unknown>> = Object.fromEntries(["report", "second"].map((id) => [id, { id, title: id, content: [{ type: "p", spans: [{ text: `Saved ${id}` }] }], objects: [], updatedAt: "2026-01-01T00:00:00.000Z" }]));
	await page.addInitScript(() => {
		const schedule = window.setTimeout.bind(window);
		window.setTimeout = (fn, delay, ...args) => schedule(fn, delay === 600 ? 120_000 : delay, ...args);
	});
	await page.route("http://dossier.test/**", async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		if (path === home) return route.fulfill({ contentType: "text/html", body: `<div id="root"${readonly ? ' data-public-token="public-report"' : ""}></div><script type="module" src="/app.js"></script>` });
		if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
		const id = path.match(/^\/gotham\/api\/v1\/dossiers\/(report|second)$/)?.[1];
		if (id) {
			if (request.method() !== "PUT") return route.fulfill({ json: documents[id] });
			const patch = request.postDataJSON();
			state.writes.push({ id, patch });
			const respond = () => {
				if (state.mode === "fail") return route.fulfill({ status: 503, json: {} });
				documents[id] = { ...documents[id], ...patch, updatedAt: new Date().toISOString() };
				return route.fulfill({ json: documents[id] });
			};
			if (state.mode === "hold") {
				state.held.push(respond);
				return;
			}
			return respond();
		}
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto(`http://dossier.test${report}`, { waitUntil: "domcontentloaded" });
	await page.getByLabel("Dossier text", { exact: true }).waitFor();
	return state;
};

const until = async (ready: () => boolean) => {
	for (let i = 0; i < 150; i++) {
		if (ready()) return;
		await new Promise((resolve) => setTimeout(resolve, 30));
	}
	throw new Error("Timed out waiting for request");
};

const edit = async (page: Page, text: string) => {
	await page.getByLabel("Dossier text", { exact: true }).click();
	await page.keyboard.press("ControlOrMeta+End");
	await page.keyboard.type(text);
};
const navigate = async (page: Page, path: string) => {
	const dialogs: string[] = [];
	const dismiss = async (dialog: Dialog) => {
		dialogs.push(dialog.type());
		await dialog.dismiss();
	};
	page.on("dialog", dismiss);
	try {
		await page.evaluate((path) => {
			history.pushState(null, "", path);
			dispatchEvent(new PopStateEvent("popstate"));
		}, path);
		await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor({ state: path === home ? "visible" : "hidden" });
		expect(dialogs).toEqual([]);
	} finally {
		page.off("dialog", dismiss);
	}
};
const reload = async (page: Page, dirty: boolean) => {
	const cdp = await page.context().newCDPSession(page);
	const outcome = Promise.withResolvers<string>();
	const onDialog = (dialog: Dialog) => {
		void dialog.dismiss().then(() => outcome.resolve(dialog.type()), outcome.reject);
	};
	const onNavigate = (frame: Frame) => {
		if (frame === page.mainFrame()) outcome.resolve("reloaded");
	};
	const timeout = setTimeout(() => outcome.reject(new Error("Reload neither prompted nor navigated")), 15_000);
	page.on("dialog", onDialog);
	page.on("framenavigated", onNavigate);
	try {
		const [result] = await Promise.all([outcome.promise, cdp.send("Page.reload")]);
		expect(result).toBe(dirty ? "beforeunload" : "reloaded");
	} finally {
		clearTimeout(timeout);
		page.off("dialog", onDialog);
		page.off("framenavigated", onNavigate);
		await cdp.detach();
	}
};

for (const scenario of ["debounced", "inflight", "failed"] as const) {
	test(`Dossier beforeunload protects ${scenario} text and unregisters after save`, async () => {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			const state = await fixture(page);
			await edit(page, " unsaved text");
			if (scenario !== "debounced") {
				state.mode = scenario === "inflight" ? "hold" : "fail";
				await page.keyboard.press("ControlOrMeta+s");
				await until(() => state.writes.length === 1);
				if (scenario === "failed") await page.getByText(/Request failed.*503|503/).first().waitFor();
			}
			await reload(page, true);
			expect(await page.getByLabel("Dossier text", { exact: true }).textContent()).toContain("unsaved text");
			expect(state.writes.length).toBe(scenario === "debounced" ? 0 : 1);
			state.mode = "save";
			if (scenario === "inflight") await state.held[0]();
			else await page.keyboard.press("ControlOrMeta+s");
			await page.getByText("Saved", { exact: true }).waitFor();
			await reload(page, false);
			expect(await page.getByLabel("Dossier text", { exact: true }).textContent()).toContain("unsaved text");
		} finally {
			await browser.close();
		}
	});
}

test("Dossier retains unload protection through cleanup drain, another RID save, navigation, and discard", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const state = await fixture(page);
		await edit(page, " retained report text");
		state.mode = "hold";
		await navigate(page, home);
		await until(() => state.held.length === 1);
		await reload(page, true);
		state.mode = "fail";
		await state.held[0]();
		await until(() => state.writes.length === 2);
		await navigate(page, `${home}?dossier=second`);
		await edit(page, " second RID edit");
		state.mode = "save";
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		await reload(page, true);
		await navigate(page, home);
		await reload(page, true);
		await navigate(page, report);
		const recovery = page.getByRole("region", { name: "Unsaved draft recovery" });
		await recovery.getByText("View unsaved drafts", { exact: true }).click();
		expect(await recovery.getByLabel("Unsaved drafts text").inputValue()).toContain("retained report text");
		page.once("dialog", (dialog) => dialog.accept());
		await recovery.getByRole("button", { name: "Discard retained drafts" }).click();
		await recovery.waitFor({ state: "detached" });
		await reload(page, false);
		expect(state.writes.map(({ id }) => id)).toEqual(["report", "report", "second"]);
	} finally {
		await browser.close();
	}
});

test("Dossier clears unload protection after a successful cleanup drain", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const state = await fixture(page);
		await edit(page, " drain edit");
		state.mode = "hold";
		await navigate(page, home);
		await until(() => state.held.length === 1);
		await reload(page, true);
		state.mode = "save";
		await state.held[0]();
		await navigate(page, report);
		const editor = page.getByLabel("Dossier text", { exact: true });
		expect(await editor.textContent()).toContain("drain edit");
		await reload(page, false);
		expect(state.writes.length).toBe(1);
	} finally {
		await browser.close();
	}
});

for (const readonly of [false, true]) {
	test(`Dossier ${readonly ? "public readonly" : "clean"} never prompts on reload`, async () => {
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage();
			const state = await fixture(page, readonly);
			await page.getByLabel("Dossier text", { exact: true }).click();
			if (readonly) {
				await page.keyboard.type("must not edit");
				await page.keyboard.press("ControlOrMeta+s");
			}
			await reload(page, false);
			expect(state.writes).toEqual([]);
		} finally {
			await browser.close();
		}
	});
}
