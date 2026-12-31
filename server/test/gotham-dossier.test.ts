import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { cleanDossier, upgradeDossier } from "../lib/gotham-dossier";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-gotham-dossier-"));
let server: Awaited<ReturnType<typeof startServer>>;
let admin = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie: admin, origin: server.origin, "content-type": "application/json" } });
const post = (body: unknown) => call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());

beforeAll(async () => {
	writeFileSync(
		join(scratch, "dossiers.json"),
		JSON.stringify([{ id: "legacy-1", createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z", title: "Anja Vold", object: "inv_people/P1", objectType: "inv_people", notes: "first line\n\nsecond line" }]),
	);
	server = await startServer("fossantir_test_gotham_dossier", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gotham-dossier-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	admin = (await login(server.origin, "admin", "gotham-dossier-pass")).cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

test("legacy per-object dossiers import as files linked to their object", async () => {
	const list = await call("/gotham/api/v1/dossiers").then((r) => r.json());
	const legacy = list.data.find((d: { title: string }) => d.title === "Anja Vold");
	expect(legacy.id).toMatch(/^ri\.gotham-artifact\.0-0\.dossier\./);
	expect(legacy.objects).toEqual(["inv_people/P1"]);
	expect(legacy.content).toEqual([
		{ type: "p", spans: [{ text: "first line" }] },
		{ type: "p", spans: [{ text: "second line" }] },
	]);
	expect(legacy.notes).toBeUndefined();
	expect(legacy.object).toBeUndefined();
});

test("many dossiers can link the same object, and one can link none", async () => {
	const a = await post({ title: "Freight review", objects: ["inv_organizations/O1", "inv_people/P2"] });
	const b = await post({ title: "Freight review", objects: ["inv_organizations/O1"] });
	const empty = await post({ title: "Scratch" });
	expect(b.title).toBe("Freight review (2)");
	expect(empty.objects).toBeUndefined();
	const list = (await call("/gotham/api/v1/dossiers").then((r) => r.json())).data as { id: string; objects?: string[] }[];
	const linking = list.filter((d) => d.objects?.includes("inv_organizations/O1")).map((d) => d.id);
	expect(linking).toEqual(expect.arrayContaining([a.id, b.id]));
	expect(linking).not.toContain(empty.id);

	const updated = await call(`/gotham/api/v1/dossiers/${empty.id}`, {
		method: "PUT",
		body: JSON.stringify({
			objects: ["inv_people/P1", "inv_people/P1", "nope", 7],
			content: [{ type: "h1", spans: [{ text: "Scratch", bold: true, color: "red" }] }, { type: "script", spans: [{ text: "x" }] }, { type: "p", spans: [{ object: "inv_people/P1", label: "Anja Vold" }, { html: "<b>" }] }],
		}),
	}).then((r) => r.json());
	expect(updated.objects).toEqual(["inv_people/P1"]);
	expect(updated.content).toEqual([
		{ type: "h1", spans: [{ text: "Scratch", bold: true }] },
		{ type: "p", spans: [{ object: "inv_people/P1", label: "Anja Vold" }] },
	]);
	expect(updated.title).toBe("Scratch");
});

test("migration 229 rewrites stored per-object dossiers", async () => {
	const pg = new SQL(server.pg);
	try {
		await pg`insert into gotham_items (kind, id, data) values ('dossiers', 'ri.gotham-artifact.0-0.dossier.m229', ${{ title: "Old", object: "inv_events/E1", objectType: "inv_events", notes: "a\n\n\n b " }})`;
		await pg`insert into gotham_items (kind, id, data) values ('dossiers', 'ri.gotham-artifact.0-0.dossier.m229b', ${{ title: "Bare" }})`;
		await pg.unsafe(readFileSync(join(import.meta.dir, "../db/migrations/229_gotham_dossier_files.sql"), "utf8"));
		const rows = (await pg`select id, data from gotham_items where id like 'ri.gotham-artifact.0-0.dossier.m229%' order by id`) as { id: string; data: Record<string, unknown> }[];
		expect(rows[0].data).toEqual({ title: "Old", objects: ["inv_events/E1"], content: [{ type: "p", spans: [{ text: "a" }] }, { type: "p", spans: [{ text: "b" }] }] });
		expect(rows[1].data).toEqual({ title: "Bare", objects: [], content: [] });
	} finally {
		await pg`delete from gotham_items where id like 'ri.gotham-artifact.0-0.dossier.m229%'`;
		await pg.close();
	}
});

test("dossier helpers keep upgraded data stable", () => {
	const upgraded = upgradeDossier({ title: "T", object: "inv_people/P1", notes: "" });
	expect(upgraded).toEqual({ title: "T", objects: ["inv_people/P1"], content: [] });
	expect(upgradeDossier(upgraded)).toBe(upgraded);
	expect(cleanDossier({ title: "T" })).toEqual({ title: "T" });
});
