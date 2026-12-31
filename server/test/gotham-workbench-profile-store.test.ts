import { expect, test } from "bun:test";
import { SQL } from "bun";
import { chromium } from "playwright";
import { defaultProfile, readBoardProfile, remapChecks } from "../../web/gotham/workbench-profile";
import { login, startServer } from "./auth-server";

const database = `fossantir_test_wb_profile_${crypto.randomUUID().slice(0, 8)}`;
const credentials = { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "reviewer", FOSSANTIR_ADMIN_PASSWORD: "permit review password" };

test("Compass boards persist profile and remapped checks together without changing legacy boards or activity authors", async () => {
	let server: Awaited<ReturnType<typeof startServer>> | undefined;
	try {
		server = await startServer(database, credentials);
		const origin = server.origin;
		const { cookie } = await login(origin, credentials.FOSSANTIR_ADMIN_USERNAME, credentials.FOSSANTIR_ADMIN_PASSWORD);
		const request = async (path = "", method = "GET", body?: Record<string, unknown>) => {
			const response = await fetch(`${origin}/gotham/api/v1/boards${path}`, { method, headers: { cookie, origin, "content-type": "application/json" }, body: body && JSON.stringify(body) });
			expect(response.status).toBe(200);
			return response.json();
		};
		const card = { id: "one", type: "permits", pk: "library", title: "Library permit", priority: 2, assignee: "", created: "2026-12-01T12:00:00Z", checks: [true, false, true, false], stage: "intake", log: [{ at: "2026-12-01T12:00:00Z", text: "Created" }] };
		const legacy = await request("", "POST", { name: "Permit reviews", cards: [card], cardOrder: ["one"] });
		const other = await request("", "POST", { name: "Road repairs", cards: [card] });
		expect(legacy.profile).toBeUndefined();
		const profile = { version: 1, tabs: [defaultProfile.tabs[0], { id: "permits", kind: "properties", label: "Permit data", selection: { objectType: "permits", keys: ["status"] } }], checklist: [defaultProfile.checklist[1], defaultProfile.checklist[0], { id: "inspection", label: "Schedule an inspection" }] };
		const checks = remapChecks(card.checks, defaultProfile.checklist, profile.checklist);
		await request(`/${legacy.id}`, "PUT", { profile, cards: [{ ...card, checks }] });
		await request(`/${legacy.id}`, "PUT", { name: "Library permits" });
		const reopened = await request(`/${legacy.id}`);
		expect(readBoardProfile(reopened.profile)).toEqual(profile);
		expect(reopened.name).toBe("Library permits");
		expect(reopened.cardOrder).toEqual(["one"]);
		expect(reopened.cards).toEqual([{ ...legacy.cards[0], checks: [false, true, false] }]);
		expect(reopened.cards[0].log[0].by).toBe(legacy.createdBy);
		const reopenOther = await request(`/${other.id}`);
		expect(reopenOther.profile).toBeUndefined();
		expect(reopenOther.cards[0].checks).toEqual(card.checks);
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ viewport: { width: 1504, height: 840 }, extraHTTPHeaders: { cookie } });
			await page.goto(`${origin}/workspace/targetWorkbench?board=${legacy.id}`);
			await page.locator('[data-card-id="one"]').click();
			await page.getByRole("button", { name: "File", exact: true }).click();
			await page.getByRole("menuitem", { name: "Configure board profile…", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "Configure board profile" });
			await dialog.getByLabel("Panel 1 title", { exact: true }).fill("Library review");
			const saved = page.waitForResponse((response) => response.url().includes(`/gotham/api/v1/boards/${legacy.id}`) && response.request().method() === "PUT");
			await dialog.getByRole("button", { name: "Apply profile", exact: true }).click();
			await saved;
			await page.getByRole("tab", { name: "Library review", exact: true }).waitFor();
			await page.getByRole("button", { name: "File", exact: true }).and(page.locator(":focus")).waitFor();
			profile.tabs[0] = { ...profile.tabs[0], label: "Library review" };
			expect((await request(`/${legacy.id}`)).profile).toEqual(profile);
			await page.reload();
			await page.locator('[data-card-id="one"]').click();
			await page.getByRole("tab", { name: "Library review", exact: true }).waitFor();
		} finally {
			await browser.close();
		}
		const sql = new SQL(server.pg);
		try {
			const [row] = await sql`select data from gotham_items where kind = 'boards' and id = ${legacy.id}`;
			expect(row.data.profile).toEqual(profile);
			expect(row.data.cards[0].checks).toEqual([false, true, false]);
		} finally {
			await sql.close();
		}
	} finally {
		await server?.stop();
		const sql = new SQL((process.env.FOSSANTIR_PG ?? "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test").replace(/\/[^/]+$/, "/postgres"));
		try {
			await sql.unsafe(`drop database if exists ${process.env.TEST_DB_PREFIX ?? ""}${database} with (force)`);
		} finally {
			await sql.close();
		}
	}
}, 240_000);
