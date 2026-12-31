import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { when } from "../../web/gotham/gaia-comments";

const root = join(import.meta.dir, "../..");

test("relative comment times", () => {
	const now = Date.parse("2026-01-02T00:00:00Z");
	expect(when("2026-01-01T23:59:30Z", now)).toBe("just now");
	expect(when("2026-01-01T23:50:00Z", now)).toBe("10m ago");
	expect(when("2026-01-01T21:00:00Z", now)).toBe("3h ago");
	expect(when("not a date", now)).toBe("");
});

test("Comments rail posts, edits and deletes comments on a saved map and prompts to save an unsaved one", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const browser = await chromium.launch();
	type Stored = { id: string; locator: string | null; content: { text: string; references: unknown[] }; createdBy: { userId: string; time: string }; lastModifiedBy: { userId: string; time: string }; reactions: Record<string, string[]> };
	const stored: Stored[] = [];
	let failPost = false;
	let failEdit = false;
	let failDelete = false;
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			const method = route.request().method();
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "me", displayName: "Me Tester", email: "me@example.com", initials: "MT", isAdmin: false } });
			if (url.pathname === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { u1: { id: "u1", username: "me", displayName: "Me Tester", email: "me@example.com", initials: "MT" } } } });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname === "/gotham/api/v1/maps/m1") return route.fulfill({ json: { id: "m1", title: "Mock map", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
			if (url.pathname.startsWith("/comments/api/")) {
				const parts = url.pathname.split("/").filter(Boolean);
				const id = parts[4];
				const now = new Date().toISOString();
				if (method === "POST") {
					if (failPost) return route.fulfill({ status: 503, json: {} });
					const body = JSON.parse(route.request().postData() ?? "{}");
					const comment: Stored = { id: `c${stored.length + 1}`, locator: body.locator ?? null, content: body.content, createdBy: { userId: "u1", time: now }, lastModifiedBy: { userId: "u1", time: now }, reactions: {} };
					stored.push(comment);
					return route.fulfill({ json: { comment, resolvedReferences: [] } });
				}
				if (method === "PUT" && id) {
					if (failEdit) return route.fulfill({ status: 503, json: {} });
					const comment = stored.find((c) => c.id === id)!;
					comment.content = JSON.parse(route.request().postData() ?? "{}").content;
					comment.lastModifiedBy = { userId: "u1", time: new Date(Date.now() + 5000).toISOString() };
					return route.fulfill({ json: { comment, resolvedReferences: [] } });
				}
				if (method === "DELETE" && id) {
					if (failDelete) return route.fulfill({ status: 503, json: {} });
					stored.splice(stored.findIndex((c) => c.id === id), 1);
					return route.fulfill({ status: 204, body: "" });
				}
				return route.fulfill({ json: { comments: stored, resolvedReferences: [] } });
			}
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: {} }] } });
			if (url.pathname.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", lat: 52, lon: 4 }] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});

		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		const rail = page.getByRole("navigation", { name: "Map panels" });
		await rail.getByRole("button", { name: "Comments", exact: true }).click();
		const pane = page.getByRole("complementary", { name: "Comments" });
		await pane.getByText("Save this map to add comments.").waitFor();
		expect(await rail.getByRole("button", { name: "Comments", exact: true }).getAttribute("aria-pressed")).toBe("true");
		await pane.getByRole("button", { name: "Close comments" }).click();
		expect(await pane.count()).toBe(0);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Comments");

		await rail.getByRole("button", { name: "Object list", exact: true }).click();
		const list = page.getByRole("complementary", { name: "Object list" });
		expect(await rail.getByRole("button", { name: "Object list", exact: true }).getAttribute("aria-pressed")).toBe("true");
		expect(await rail.getByRole("button", { name: "Comments", exact: true }).getAttribute("aria-pressed")).toBe("false");
		await list.getByRole("button", { name: "Close object list" }).click();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Object list");
		await rail.getByRole("button", { name: "Object list", exact: true }).click();
		await list.getByRole("button", { name: "Amsterdam" }).click();
		await page.getByRole("complementary", { name: "Selection" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Selection");

		await page.goto("http://localhost/workspace/gaiaHomeApp?map=m1");
		await page.locator(".gx-map-area").waitFor();
		await rail.getByRole("button", { name: "Comments", exact: true }).click();
		await pane.getByText("No comments yet.").waitFor();
		const submit = pane.getByRole("button", { name: "Comment", exact: true });
		expect(await submit.isDisabled()).toBe(true);
		const box = pane.getByRole("textbox", { name: "Add a comment" });
		failPost = true;
		await box.fill("Check the northern approach");
		await submit.click();
		await pane.getByText("Comment could not be posted.").waitFor();
		expect(await pane.getByRole("alert").getByRole("button", { name: "Retry", exact: true }).count()).toBe(0);
		expect(await box.inputValue()).toBe("Check the northern approach");
		failPost = false;
		await submit.click();
		await pane.getByText("Check the northern approach").waitFor();
		await page.waitForFunction(() => (document.querySelector("[aria-label='Add a comment']") as HTMLTextAreaElement).value === "");
		expect(await pane.getByText("Comment could not be posted.").count()).toBe(0);
		await box.fill("Second note via shortcut");
		await box.press("Control+Enter");
		await pane.getByText("Second note via shortcut").waitFor();
		expect(stored.map((c) => c.content.text)).toEqual(["Check the northern approach", "Second note via shortcut"]);
		await pane.getByText("Me Tester").first().waitFor();

		await pane.getByRole("button", { name: "Edit comment" }).first().click();
		await pane.getByRole("textbox", { name: "Edit comment" }).fill("Check the southern approach");
		failEdit = true;
		await pane.getByRole("button", { name: "Save", exact: true }).click();
		await pane.getByText("Comment could not be updated.").waitFor();
		expect(await pane.getByRole("alert").getByRole("button", { name: "Retry", exact: true }).count()).toBe(0);
		expect(await pane.getByRole("textbox", { name: "Edit comment" }).inputValue()).toBe("Check the southern approach");
		failEdit = false;
		await pane.getByRole("button", { name: "Save", exact: true }).click();
		await pane.getByText("Check the southern approach").waitFor();
		await pane.getByText("(edited)", { exact: false }).waitFor();
		expect(await pane.getByText("Comment could not be updated.").count()).toBe(0);
		failDelete = true;
		await pane.getByRole("button", { name: "Delete comment" }).last().click();
		await pane.getByText("Comment could not be deleted.").waitFor();
		expect(await pane.getByRole("alert").getByRole("button", { name: "Retry", exact: true }).count()).toBe(0);
		expect(stored.length).toBe(2);
		failDelete = false;
		await pane.getByRole("button", { name: "Delete comment" }).last().click();
		await page.waitForFunction(() => !document.body.textContent?.includes("Second note via shortcut"));
		expect(stored.map((c) => c.content.text)).toEqual(["Check the southern approach"]);
		expect(await pane.getByText("Comment could not be deleted.").count()).toBe(0);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
