import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { type BoardProfile, defaultProfile } from "../web/gotham/workbench-profile";

const root = `${import.meta.dir}/..`;
const faces = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;
const viewport = { width: 1504, height: 840 };
const deviceScaleFactor = 1.5;
const shellOffset = 32;
const card = {
	id: "4321", type: "case", pk: "permit", title: "Permit review", stage: "intake", priority: 1,
	checks: [true, false, false, false], assignee: "", created: "2026-11-30T12:00:00Z",
	log: ["Case created", "Review note added", "Priority updated"].map((text, index) => ({
		text, at: new Date(Date.UTC(2026, 10, 30, 12, index * 15)).toISOString(), by: "civilian-reviewer",
	})),
};
const person = { id: "civilian-reviewer", username: "reviewer", displayName: "Civilian Facilities Records Reviewer", initials: "CR" };

const permitProfile: BoardProfile = {
	version: 1,
	tabs: [
		{ id: "checklist", kind: "checklist", label: "Review steps" },
		{ id: "permit", kind: "properties", label: "Permit status", selection: { objectType: "case", keys: ["status"] } },
		{ id: "site", kind: "properties", label: "Site", selection: { objectType: "case", keys: ["site"] } },
		...defaultProfile.tabs.slice(1),
	],
	checklist: ["Confirm the application", "Check site records", "Review the inspection", "Notify the applicant", "Publish the decision"].map((label, index) => ({ id: `permit-${index}`, label })),
};
const permitProperties = { status: { displayName: "Status" }, site: { displayName: "Facility" } };
const permitObject = { __apiName: "case", __primaryKey: "permit", status: "Pending inspection", site: "Municipal library" };

export async function captureWorkbenchDetail(out: string, configured = false, classicScrollbars = false) {
	const profile = configured ? permitProfile : undefined;
	const selectedCard = profile ? { ...card, checks: [true, false, true, false, false] } : card;
	const build = await Bun.build({ entrypoints: [`${root}/server/test/fixtures/workbench-detail-mounted.tsx`], target: "browser" });
	const script = await build.outputs.find((item) => item.path.endsWith(".js"))?.text();
	if (!build.success || !script) throw new Error("could not build the Workbench fixture");
	const css = await Promise.all([
		Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(),
		Bun.file(`${root}/web/gotham/gotham.css`).text(),
		build.outputs.find((item) => item.path.endsWith(".css"))?.text(),
	]);
	const fonts = faces.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${hash}.woff2) format("woff2")}`).join("");
	const html = `<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:calc(100vh - ${shellOffset}px);margin-top:${shellOffset}px"></div><script type="module" src="/app.js"></script></body></html>`;
	const browser = await chromium.launch(classicScrollbars ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {});
	try {
		const page = await browser.newPage({ viewport, deviceScaleFactor, locale: "en-US", timezoneId: "UTC" });
		await page.route("**/*", async (route) => {
			const { origin, pathname } = new URL(route.request().url());
			if (origin !== "http://127.0.0.1") return route.abort();
			const font = faces.find(([, hash]) => pathname === `/fonts/${hash}.woff2`);
			if (font) return route.fulfill({ contentType: "font/woff2", body: Buffer.from(await Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`).arrayBuffer()) });
			if (pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
			if (pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: `${fonts}${css.join("\n")}` });
			if (pathname === "/workspace/targetWorkbench") return route.fulfill({ contentType: "text/html", body: html });
			if (pathname === "/gotham/api/v1/boards") return route.fulfill({ json: { data: [{ id: "civilian-board", name: "Investigations collection", cards: [selectedCard], profile }] } });
			if (pathname === "/gotham/api/settings") return route.fulfill({ json: { defaults: {} } });
			if (pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "case", displayName: "Civilian case", properties: configured ? permitProperties : {} }] } });
			if (configured && pathname.endsWith("/objects/case/permit")) return route.fulfill({ json: permitObject });
			if (pathname === "/gotham/api/users") return route.fulfill({ json: { data: [person] } });
			if (pathname === "/gotham/api/users/resolve") return route.fulfill({ json: { data: { [person.id]: person } } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://127.0.0.1/workspace/targetWorkbench");
		const loaded = await page.evaluate(async (weights) => {
			const sets = await Promise.all(weights.map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)));
			return sets.every((set) => set.some((font) => font.status === "loaded"));
		}, faces.map(([weight]) => weight));
		if (!loaded) throw new Error("could not load the bundled Workbench fonts");
		const boardCard = page.locator(`.gx-wb-card[data-card-id="${card.id}"][aria-pressed="false"]`);
		await boardCard.waitFor();
		const board = await page.screenshot({ animations: "disabled" });
		await boardCard.click();
		const panel = page.getByRole("complementary", { name: "Card details" });
		await panel.getByText("Requirements", { exact: true }).waitFor();
		const scrollbarGutter = await page.locator(".gx-wb-columns").evaluate((element) => element.offsetHeight - element.clientHeight);
		const bounds = await panel.boundingBox();
		if (!bounds) throw new Error("card details not visible");
		const checklist = await page.screenshot({ animations: "disabled" });
		await panel.getByRole("tab", { name: "Activity", exact: true }).click();
		await panel.locator(".gx-wb-log-text").filter({ hasText: "Priority updated" }).waitFor();
		await panel.getByText(person.displayName, { exact: true }).first().waitFor();
		const activity = await page.screenshot({ animations: "disabled" });
		let properties: Buffer | undefined;
		if (configured) {
			await panel.getByRole("tab", { name: "Permit status", exact: true }).click();
			await panel.getByText(permitObject.status, { exact: true }).waitFor();
			properties = await page.screenshot({ animations: "disabled" });
		}
		const manifest = { viewport, deviceScaleFactor, shellOffset, panelCssBounds: bounds, fontWeights: faces.map(([weight]) => weight), card: selectedCard, ...(classicScrollbars ? { classicScrollbars, scrollbarGutter } : {}), ...(profile ? { profile, permitObject } : {}) };
		await mkdir(out, { recursive: true });
		await writeFile(join(out, "board.png"), board, { flag: "wx" });
		await writeFile(join(out, "checklist.png"), checklist, { flag: "wx" });
		await writeFile(join(out, "activity.png"), activity, { flag: "wx" });
		if (properties) await writeFile(join(out, "properties.png"), properties, { flag: "wx" });
		await writeFile(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
		return manifest;
	} finally {
		await browser.close();
	}
}

if (import.meta.main) {
	const [out, mode] = process.argv.slice(2);
	if (!out || (mode && !["--configured", "--classic-scrollbars"].includes(mode)) || process.argv.length > 4) throw new Error("usage: bun scripts/capture-gotham-workbench-detail.ts output-directory [--configured | --classic-scrollbars]");
	await captureWorkbenchDetail(out, mode === "--configured", mode === "--classic-scrollbars");
}
