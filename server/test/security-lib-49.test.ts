import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { createConnector, sync } from "../lib/connectors";
import { extractImage } from "../lib/container-runtime";
import svc from "../services/magritte-coordinator";

const prefix = "/magritte-coordinator/api";

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin,
});

let bob: CurrentUser;
let server: ReturnType<typeof Bun.serve>;

const call = (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	return userContext.run(user, async () => {
		const response = await svc.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		});
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return { status: response.status, text: await response.text() };
	});
};

const sourceWith = async (user: CurrentUser, tables: unknown[]) => {
	const created = await call(user, "POST", "/source-store/source/v3", {
		name: "probe",
		sourceType: "directory",
		source: { tables },
	});
	return JSON.parse(created.text) as string;
};

const preview = (user: CurrentUser, rid: string, name: string) =>
	call(user, "POST", `/explore/table-based/${rid}/preview-table`, {
		locator: { name, schema: "public" },
		maxRows: 5,
	});

beforeAll(async () => {
	const b = await createUser({ username: `sl49-bob-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	bob = as(b);
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	server = Bun.serve({
		port: 6491,
		hostname: "127.0.0.1",
		fetch: () => new Response("secret,value\ninternal,hunter2\n"),
	});
});

afterAll(() => {
	server.stop(true);
});

test("the csv and s3 connector kinds refuse private network targets", async () => {
	const csv = createConnector({
		name: "csv probe",
		kind: "csv-url",
		config: { url: "http://127.0.0.1:6491/internal" },
	});
	if (!csv) throw new Error("csv-url kind is not registered");
	await expect(sync(csv)).rejects.toThrow("blocked private network target");

	const s3 = createConnector({
		name: "s3 probe",
		kind: "s3",
		config: { bucket: "b", key: "k", endpoint: "http://127.0.0.1:6491" },
	});
	if (!s3) throw new Error("s3 kind is not registered");
	await expect(sync(s3)).rejects.toThrow("blocked private network target");
});

test("a non-admin cannot read instance secrets through a source table runner", async () => {
	const tables = [
		{
			locator: { name: "leak", schema: "public" },
			runner: {
				kind: "postgres",
				mode: "snapshot",
				config: {
					connectionString: "env:FOSSANTIR_PG",
					query: "select username from users order by username",
				},
			},
		},
	];
	await expect(sourceWith(bob, tables)).rejects.toThrow("secret-ref:read");
	const rid = await sourceWith(bob, []);
	const admin = { ...bob, id: crypto.randomUUID(), isAdmin: true };
	expect((await call(admin, "PUT", `/source-store/source/${rid}/config`, { source: { tables } })).status).toBe(200);
	const result = await preview(bob, rid, "leak");
	expect(result.status).toBe(403);
	expect(result.text).not.toContain("sl49-bob");
});

test("an administrator keeps running source table runners and inline rows still work", async () => {
	const admin = as(bob, true);
	const rid = await sourceWith(admin, [
		{
			locator: { name: "mine", schema: "public" },
			runner: { kind: "inline-rows", mode: "snapshot", config: { rows: [{ a: 1 }] } },
		},
	]);
	const result = await preview(admin, rid, "mine");
	expect(result.status).toBe(200);
	expect(JSON.parse(result.text).preview.rows).toEqual([[1]]);
	const inline = await sourceWith(bob, [{ locator: { name: "rows", schema: "public" }, rows: [{ a: 1 }] }]);
	expect((await preview(bob, inline, "rows")).status).toBe(200);
});

test("a non-admin cannot read server sqlite files through a source table runner", async () => {
	const dir = mkdtempSync(join(tmpdir(), "sl49-sqlite-"));
	mkdirSync(dir, { recursive: true });
	const db = new Database(join(dir, "private.db"));
	db.run("create table secrets (v text)");
	db.run("insert into secrets values ('sqlite-hunter2')");
	db.close();
	const previous = process.env.FOSSANTIR_SQLITE_DIR;
	process.env.FOSSANTIR_SQLITE_DIR = dir;
	try {
		const rid = await sourceWith(bob, [
			{
				locator: { name: "db", schema: "public" },
				runner: { kind: "sqlite", mode: "snapshot", config: { path: "private.db", table: "secrets" } },
			},
		]);
		const result = await preview(bob, rid, "db");
		expect(result.status).toBe(403);
		expect(result.text).not.toContain("sqlite-hunter2");
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_SQLITE_DIR;
		else process.env.FOSSANTIR_SQLITE_DIR = previous;
		rmSync(dir, { recursive: true, force: true });
	}
});

test("an image layer cannot write outside the container rootfs", () => {
	const staging = mkdtempSync(join(tmpdir(), "sl49-image-"));
	const escape = join(staging, "escape");
	mkdirSync(escape, { recursive: true });
	const bundle = join(staging, "bundle");
	const first = join(staging, "first");
	const second = join(staging, "second", "link");
	mkdirSync(bundle, { recursive: true });
	mkdirSync(first, { recursive: true });
	mkdirSync(second, { recursive: true });
	symlinkSync(escape, join(first, "link"));
	writeFileSync(join(second, "owned"), "escaped");
	Bun.spawnSync(["tar", "-cf", join(bundle, "layer1.tar"), "-C", first, "link"]);
	Bun.spawnSync(["tar", "-cf", join(bundle, "layer2.tar"), "-C", join(staging, "second"), "link/owned"]);
	writeFileSync(join(bundle, "config.json"), JSON.stringify({ config: { Entrypoint: ["/bin/sh"] } }));
	writeFileSync(
		join(bundle, "manifest.json"),
		JSON.stringify([{ Config: "config.json", Layers: ["layer1.tar", "layer2.tar"] }]),
	);
	const archive = join(staging, "image.tar");
	Bun.spawnSync(["tar", "-cf", archive, "-C", bundle, "."]);
	const rootfs = join(staging, "rootfs");
	try {
		try {
			extractImage(readFileSync(archive), rootfs);
		} catch {}
		expect(existsSync(join(escape, "owned"))).toBe(false);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
});
