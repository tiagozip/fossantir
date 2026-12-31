import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duckdb } from "../query/connections";
import { quoteString } from "../query/sql";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let admin = "";
let user = "";
let scratch = "";
let dataRoot = "";

const call = (token: string, path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		headers: {
			"content-type": "application/json",
			origin: server.origin,
			authorization: `Bearer ${token}`,
			...(init.headers ?? {}),
		},
	});

beforeAll(async () => {
	scratch = mkdtempSync(join(tmpdir(), "sec-preview-"));
	dataRoot = join(scratch, "data");
	mkdirSync(dataRoot, { recursive: true });
	server = await startServer("fossantir_sec_path_preview", {
		FOSSANTIR_DATA_DIR: dataRoot,
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "admin password",
	});
	admin = (await login(server.origin, "admin", "admin password")).jwt;
	const created = await call(admin, "/fossantir/api/admin/users", {
		method: "POST",
		body: JSON.stringify({ username: "mallory", displayName: "Mallory", password: "mallory password 1" }),
	});
	expect(created.status).toBe(200);
	user = (await login(server.origin, "mallory", "mallory password 1")).jwt;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

const previewOf = async (registeredPath: string, content?: string) => {
	const dataset = await (
		await call(user, "/foundry-catalog/api/catalog/datasets", {
			method: "POST",
			body: JSON.stringify({ name: "mine" }),
		})
	).json();
	const rid = dataset.rid as string;
	const txn = await (
		await call(user, `/foundry-catalog/api/catalog/datasets/${rid}/transactions`, {
			method: "POST",
			body: JSON.stringify({ transactionType: "SNAPSHOT", branchId: "master" }),
		})
	).json();
	await call(user, `/foundry-catalog/api/catalog/datasets/${rid}/transactions/${txn.rid}/files/register`, {
		method: "POST",
		body: JSON.stringify({ files: [{ logicalPath: registeredPath, ...(content === undefined ? {} : { content }) }] }),
	});
	await call(user, `/foundry-catalog/api/catalog/datasets/${rid}/transactions/${txn.rid}/commit`, {
		method: "POST",
		body: "{}",
	});
	await call(user, `/foundry-metadata/api/schemas/datasets/${rid}/branches/master`, {
		method: "POST",
		body: JSON.stringify({ fieldSchemaList: [{ name: "secret", type: "STRING" }] }),
	});
	const preview = await call(user, `/contour/api/dataset-preview/v2/${rid}/branches/master/async`);
	return { status: preview.status, body: await preview.text() };
};

const makeParquet = async (dir: string, name: string, value: string) => {
	mkdirSync(dir, { recursive: true });
	const target = join(dir, name);
	await duckdb(
		`COPY (SELECT ${quoteString("duckdb", value)} AS secret) TO ${quoteString("duckdb", target)} (FORMAT PARQUET)`,
		[],
		[],
		undefined,
		dir,
	);
	return target;
};

test("a registered absolute path never reads a parquet file outside the dataset store", async () => {
	const victim = await makeParquet(join(scratch, "outside"), "victim.parquet", "absolute-leak");
	const result = await previewOf(victim);
	expect(result.body).not.toContain("absolute-leak");
});

test("a registered path with parent segments never reads a parquet file outside the dataset store", async () => {
	await makeParquet(join(scratch, "outside"), "victim2.parquet", "relative-leak");
	const result = await previewOf("../outside/victim2.parquet");
	expect(result.body).not.toContain("relative-leak");
});

test("a registered path never reads another dataset's stored parquet", async () => {
	await makeParquet(join(dataRoot, "datasets", "someone-else", "master", "txn"), "part-0.parquet", "tenant-leak");
	const result = await previewOf("datasets/someone-else/master/txn/part-0.parquet");
	expect(result.body).not.toContain("tenant-leak");
});

test("a dataset's own uploaded csv still previews", async () => {
	const result = await previewOf("part-0.csv", "secret\nvisible-to-owner\n");
	expect(result.status).toBe(200);
	expect(result.body).toContain("visible-to-owner");
});
