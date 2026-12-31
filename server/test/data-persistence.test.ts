import { afterAll, expect, test } from "bun:test";
import { login } from "./auth-server";
import { freePort } from "./free-port";

const port = freePort();
const origin = `http://localhost:${port}`;
const headers = { "content-type": "application/json", cookie: "" };
let server: ReturnType<typeof Bun.spawn> | undefined;

const start = async () => {
	server = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: {
			...process.env,
			PORT: port,
			FOSSANTIR_FETCH_HOST: "",
			FOSSANTIR_SOURCES: "0",
			FOSSANTIR_ADMIN_USERNAME: "datapersist",
			FOSSANTIR_ADMIN_PASSWORD: "datapersist password",
		},
		stdout: "ignore",
		stderr: "pipe",
	});
	for (let attempt = 0; attempt < 600; attempt++) {
		if (server.exitCode !== null)
			throw new Error(
				await new Response(server.stderr as ReadableStream).text(),
			);
		try {
			await fetch(`${origin}/login/methods`);
			headers.cookie = (
				await login(origin, "datapersist", "datapersist password")
			).cookie;
			return;
		} catch {
			await Bun.sleep(100);
		}
	}
	throw new Error("server did not start");
};

const stop = async () => {
	server?.kill();
	await server?.exited;
};

const call = async (path: string, init: RequestInit = {}) => {
	const response = await fetch(`${origin}${path}`, {
		...init,
		headers: { ...headers, ...(init.headers as Record<string, string>) },
	});
	expect(response.status).toBeLessThan(300);
	return response.json();
};

afterAll(stop);

test("uploaded datasets survive a server restart", async () => {
	await start();
	const suffix = crypto.randomUUID().slice(0, 8);
	const created = await call("/fossantir/api/data/datasets", {
		method: "POST",
		body: JSON.stringify({ name: `persist-${suffix}` }),
	});
	await call(`/fossantir/api/data/datasets/${created.rid}/rows`, {
		method: "POST",
		headers: { "content-type": "text/csv" },
		body: "a,b\n1,x\n2,y\n",
	});
	const ingested = await call("/fossantir/api/ingest/datasets", {
		method: "POST",
		body: JSON.stringify({
			name: `ingest-${suffix}`,
			format: "csv",
			content: "k\n1\n2\n3\n",
		}),
	});
	await stop();
	await start();
	const one = await call(`/fossantir/api/data/datasets/${created.rid}`);
	expect(one.rowCount).toBe(2);
	const listed = await call("/fossantir/api/data/datasets");
	expect(listed.datasets.map((d: { rid: string }) => d.rid)).toContain(
		created.rid,
	);
	const again = await call(`/fossantir/api/ingest/datasets/${ingested.rid}`);
	expect(again.rowCount).toBe(3);
	expect(again.format).toBe("csv");
	const removed = await call(`/fossantir/api/ingest/datasets/${ingested.rid}`, {
		method: "DELETE",
	});
	expect(removed.deleted).toBe(ingested.rid);
}, 180000);

test("binary files and typed ingest columns survive a restart with an empty data directory", async () => {
	const dataDir = `/tmp/fossantir-binary-${crypto.randomUUID()}`;
	await stop();
	const previousDir = process.env.FOSSANTIR_DATA_DIR;
	process.env.FOSSANTIR_DATA_DIR = dataDir;
	await start();
	const suffix = crypto.randomUUID().slice(0, 8);
	const bytes = new Uint8Array([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xc3, 0x28,
	]);
	const imported = await call(
		`/foundry-ml/api/import/v1/parent/${encodeURIComponent("ri.compass.main.folder.0")}/file/model-${suffix}.bin`,
		{
			method: "POST",
			headers: { "content-type": "application/octet-stream" },
			body: bytes,
		},
	);
	const ingested = await call("/fossantir/api/ingest/datasets", {
		method: "POST",
		body: JSON.stringify({
			name: `typed-${suffix}`,
			format: "csv",
			content:
				"flag,day,at,big,n\ntrue,2024-01-02,2024-01-02T03:04:05Z,9007199254740,1\nfalse,2024-02-03,2024-02-03 04:05:06,1,2\n",
		}),
	});
	expect(
		Object.fromEntries(
			ingested.schema.map((f: { name: string; type: string }) => [
				f.name,
				f.type,
			]),
		),
	).toEqual({
		flag: "BOOLEAN",
		day: "DATE",
		at: "TIMESTAMP",
		big: "LONG",
		n: "INTEGER",
	});
	await stop();
	await Bun.$`rm -rf ${dataDir}`;
	await start();
	const download = async (path: string) => {
		const response = await fetch(`${origin}${path}`, { headers });
		expect(response.status).toBe(200);
		return response;
	};
	const catalog = await download(
		`/foundry-data-proxy/api/dataproxy/datasets/${imported.datasetRid}/transactions/${imported.transactionRid}/model-${suffix}.bin`,
	);
	expect(catalog.headers.get("content-length")).toBe(String(bytes.byteLength));
	expect(new Uint8Array(await catalog.arrayBuffer())).toEqual(bytes);
	const branch = await download(
		`/foundry-data-proxy/api/web/dataproxy/datasets/${imported.datasetRid}/branches/master/model-${suffix}.bin`,
	);
	expect(new Uint8Array(await branch.arrayBuffer())).toEqual(bytes);
	expect(
		new Uint8Array(
			await Bun.file(
				`${dataDir}/datasets/${encodeURIComponent(imported.datasetRid)}/master/${encodeURIComponent(imported.transactionRid)}/model-${suffix}.bin`,
			).arrayBuffer(),
		),
	).toEqual(bytes);
	const files = await call(
		`/foundry-catalog/api/catalog/datasets/${imported.datasetRid}/views2/master/files`,
	);
	expect(files.values[0].sizeBytes).toBe(bytes.byteLength);
	const query = await call("/foundry-sql-server/api/queries", {
		method: "POST",
		body: JSON.stringify({
			query: `select max(day) as d, max("at") as t, sum(big) as s from \`typed-${suffix}\` where flag`,
		}),
	});
	const text = JSON.stringify(query);
	expect(text).toContain("2024-01-02");
	expect(text).toContain("03:04:05");
	expect(text).toContain("9007199254740");
	await stop();
	process.env.FOSSANTIR_DATA_DIR = previousDir;
	await Bun.$`rm -rf ${dataDir}`;
}, 180000);
