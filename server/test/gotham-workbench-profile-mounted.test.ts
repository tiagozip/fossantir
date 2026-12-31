import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Page } from "playwright";
import type { defaultProfile } from "../../web/gotham/workbench-profile";

let page: Page;
let browser: Awaited<ReturnType<typeof chromium.launch>>;
let server: ReturnType<typeof Bun.serve>;
let stored: Record<string, unknown>;
let writes = 0;
const requirement = "Publish the municipal environmental review summary for public inspection, notify the applicant of the decision, and attach the inspection record to the permit before closing the case";
const edit = () => page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "configure-board-profile" })));

beforeAll(async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-detail-mounted.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const script = await build.outputs.find((item) => item.path.endsWith(".js"))?.text();
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text() + await build.outputs.find((item) => item.path.endsWith(".css"))?.text();
	stored = { id: "board", name: "Permit reviews", cards: [{ id: "permit", type: "case", pk: "p1", title: "Library permit", stage: "intake", priority: 2, checks: [true, false, false, false], assignee: "", created: "2026-11-30T12:00:00Z", log: [] }] };
	server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/workspace/targetWorkbench") return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		if (path === "/gotham/api/v1/boards/board" && request.method === "PUT") { stored = { ...stored, ...await request.json() }; writes++; return Response.json(stored); }
		if (path === "/gotham/api/v1/boards/board") return Response.json(stored);
		if (path === "/gotham/api/v1/boards") return Response.json({ data: [stored] });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Permit", properties: { status: { displayName: "Permit status" }, summary: { displayName: "Review summary" } } }] });
		if (path.endsWith("/objects/case/p1")) return Response.json({ __apiName: "case", __primaryKey: "p1", status: "Pending inspection", summary: "Public library extension" });
		if (path === "/gotham/api/settings") return Response.json({ defaults: {} });
		return Response.json({ data: [] });
	} });
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1504, height: 840 } });
	await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench`);
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop(true);
});

test("profile editor applies real panels and identity-preserving checklist changes", async () => {
		await page.locator('[data-card-id="permit"]').click();
		expect(await page.getByRole("tab").allTextContents()).toEqual(["Checklist", "Profile", "Links", "Activity"]);
		await edit();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Panel 1 title", { exact: true }).fill("Review requirements");
		await dialog.getByLabel("Requirement 1", { exact: true }).fill("Confirm source permit");
		await dialog.getByRole("button", { name: "Move requirement 1 down", exact: true }).click();
		await dialog.getByRole("button", { name: "Add requirement", exact: true }).click();
		await dialog.getByLabel("Requirement 5", { exact: true }).fill(requirement);
		await dialog.getByRole("button", { name: "Add panel", exact: true }).click();
		await dialog.getByLabel("Panel 5 title", { exact: true }).fill("Permit status");
		await dialog.locator("select").nth(1).selectOption("case");
		await dialog.getByText("Review summary", { exact: true }).click();
		expect(await dialog.getByRole("checkbox", { name: "Review summary", exact: true }).isChecked()).toBe(false);
		await dialog.getByRole("button", { name: "Move panel 5 up", exact: true }).click();
		await dialog.getByRole("button", { name: "Apply profile", exact: true }).click();
		await page.getByRole("tab", { name: "Review requirements", exact: true }).waitFor();
		expect(await page.getByRole("tab").allTextContents()).toEqual(["Review requirements", "Profile", "Links", "Permit status", "Activity"]);
		expect(await page.locator(".gx-wb-req").allTextContents()).toEqual(["Add a summary", "Confirm source permit", "Verify details", "Get approval", requirement]);
		expect(await page.getByRole("button", { name: "Confirm source permit", exact: true }).getAttribute("aria-pressed")).toBe("true");
		expect(await page.getByRole("button", { name: "Add a summary", exact: true }).getAttribute("aria-pressed")).toBe("false");
}, 240_000);

test("configured property panels load live fields and long requirements persist without row overlap", async () => {
		await page.getByRole("tab", { name: "Permit status", exact: true }).click();
		await page.getByText("Pending inspection", { exact: true }).waitFor();
		expect(await page.getByText("Public library extension", { exact: true }).count()).toBe(0);
		await page.getByRole("tab", { name: "Profile", exact: true }).click();
		await page.getByText("Public library extension", { exact: true }).waitFor();
		await page.getByRole("tab", { name: "Review requirements", exact: true }).click();
		const save = page.waitForResponse((response) => response.request().method() === "PUT" && response.request().postDataJSON()?.cards?.[0]?.checks?.[4] === true);
		const requirementRow = page.getByRole("button", { name: requirement, exact: true });
		await requirementRow.click();
		await save;
		await page.setViewportSize({ width: 320, height: 700 });
		await requirementRow.scrollIntoViewIfNeeded();
		const longRow = await requirementRow.boundingBox();
		const priorRow = await page.getByRole("button", { name: "Get approval", exact: true }).boundingBox();
		expect(longRow && priorRow ? longRow.y >= priorRow.y + priorRow.height : false).toBe(true);
		expect(longRow?.height ?? 0).toBeGreaterThan(53);
		expect((stored.cards as { checks: boolean[] }[])[0].checks).toEqual([false, true, false, false, true]);
}, 240_000);

test("configured checklist reloads and invalid or cancelled drafts do not overwrite it", async () => {
		const requirementRow = page.getByRole("button", { name: requirement, exact: true });
		const dialog = page.getByRole("dialog");
		await page.setViewportSize({ width: 1504, height: 840 });
		await page.reload();
		await page.locator('[data-card-id="permit"]').click();
		expect(await requirementRow.getAttribute("aria-pressed")).toBe("true");
		const beforeCancel = structuredClone(stored);
		await edit();
		await dialog.getByLabel("Panel 1 title", { exact: true }).fill("");
		expect(await dialog.getByRole("button", { name: "Apply profile", exact: true }).isDisabled()).toBe(true);
		await dialog.getByLabel("Panel 1 title", { exact: true }).fill("Discard this title");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(stored).toEqual(beforeCancel);
		expect(writes).toBeGreaterThan(0);
		expect((stored.profile as typeof defaultProfile).version).toBe(1);
		await page.getByRole("complementary", { name: "Card details" }).waitFor();
}, 240_000);
