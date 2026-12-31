import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { SQL } from "bun";
import { login } from "./auth-server";

let origin = "";
let cookie = "";
let stopServer: (() => Promise<void>) | undefined;
const dataDir = `${import.meta.dir}/../../.local/dataset-redirect-test`;
const rid = "ri.foundry.main.dataset.flights";
const target = `/workspace/dataset/preview/${rid}`;

beforeAll(async () => {
	const base =
		process.env.FOSSANTIR_PG ??
		"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";
	const database = `${process.env.TEST_DB_PREFIX ?? ""}fossantir_r13_dataset_redirect_test`;
	const admin = new SQL(base);
	const existing =
		await admin`select 1 from pg_database where datname = ${database}`;
	if (existing.length === 0) await admin.unsafe(`create database ${database}`);
	await admin.close();

	const pg = base.replace(/\/[^/]+$/, `/${database}`);
	const db = new SQL(pg);
	await db.unsafe("drop schema public cascade; create schema public;");
	await db.close();

	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port;
	probe.stop(true);
	origin = `http://localhost:${port}`;
	const proc = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: {
			...process.env,
			PORT: String(port),
			FOSSANTIR_FETCH_HOST: "",
			FOSSANTIR_SOURCES: "0",
			FOSSANTIR_PG: pg,
			FOSSANTIR_ADMIN_USERNAME: "sweep",
			FOSSANTIR_ADMIN_PASSWORD: "dataset redirect test password",
			FOSSANTIR_DATA_DIR: dataDir,
		},
		stdout: "ignore",
		stderr: "pipe",
	});
	stopServer = async () => {
		proc.kill();
		await proc.exited;
		rmSync(dataDir, { recursive: true, force: true });
	};
	for (let attempt = 0; attempt < 900; attempt++) {
		if (proc.exitCode !== null)
			throw new Error(await new Response(proc.stderr).text());
		const ok = await fetch(`${origin}/login/methods`).then(
			(r) => r.ok,
			() => false,
		);
		if (ok) break;
		await Bun.sleep(100);
	}
	cookie = (await login(origin, "sweep", "dataset redirect test password"))
		.cookie;
}, 180000);

afterAll(async () => {
	await stopServer?.();
});

const get = (path: string, redirect: RequestRedirect = "manual") =>
	fetch(`${origin}${path}`, {
		headers: { cookie, accept: "text/html" },
		redirect,
	});

test("bare dataset routes redirect to the seeded native preview and preserve the query", async () => {
	for (const path of ["/workspace/dataset", "/workspace/dataset/"]) {
		const response = await get(`${path}?branch=master`);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			`${origin}${target}?branch=master`,
		);
		const followed = await get(path, "follow");
		expect(followed.status).toBe(200);
		expect(new URL(followed.url).pathname).toBe(target);
		expect(await followed.text()).toContain('<base href="/workspace/dataset/">');
	}
});

test("the redirect destination has real seeded preview rows and schema", async () => {
	const response = await get(
		`/contour/api/dataset-preview/v2/${rid}/branches/master/async`,
	);
	expect(response.status).toBe(200);
	const preview = await response.json();
	expect(preview.type).toBe("success");
	expect(
		preview.success.foundryFields.map((field: { name: string }) => field.name),
	).toEqual(["flight_id", "origin", "dest", "delay_min", "date"]);
	expect(preview.success.rows).toHaveLength(3);
	expect(preview.success.rows[0].slice(0, 4)).toEqual([1, "JFK", "LAX", 12]);
});

test("explicit preview URLs remain unchanged", async () => {
	const response = await get(target);
	expect(response.status).toBe(200);
	expect(response.headers.get("location")).toBeNull();
});
