import { afterAll, beforeAll, expect, test } from "bun:test";
import { createConnector, listS3Objects, sync } from "../lib/connectors";
import { previewRows } from "../lib/dataset-rows";
import { transactions } from "../lib/store";

const objects = new Map<string, { body: string; etag: string }>();
const auth: string[] = [];
let server: ReturnType<typeof Bun.serve>;
let endpoint = "";

const put = (key: string, body: string) =>
	objects.set(key, { body, etag: `"${Bun.hash(body).toString(16)}"` });

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const url = new URL(req.url);
			auth.push(req.headers.get("authorization") ?? "");
			const path = decodeURIComponent(url.pathname.replace(/^\/bucket\/?/, ""));
			if (!path && url.searchParams.get("list-type") === "2") {
				const prefix = url.searchParams.get("prefix") ?? "";
				const max = Number(url.searchParams.get("max-keys") ?? 1000);
				const start = Number(url.searchParams.get("continuation-token") ?? 0);
				const keys = [...objects.keys()]
					.filter((k) => k.startsWith(prefix))
					.sort();
				const page = keys.slice(start, start + max);
				const truncated = start + max < keys.length;
				const contents = page
					.map(
						(k) =>
							`<Contents><Key>${k}</Key><ETag>${objects.get(k)?.etag.replace(/"/g, "&quot;")}</ETag><LastModified>2026-11-26T00:00:00.000Z</LastModified></Contents>`,
					)
					.join("");
				return new Response(
					`<?xml version="1.0"?><ListBucketResult><IsTruncated>${truncated}</IsTruncated>${contents}${truncated ? `<NextContinuationToken>${start + max}</NextContinuationToken>` : ""}</ListBucketResult>`,
					{ headers: { "content-type": "application/xml" } },
				);
			}
			const object = objects.get(path);
			if (!object) return new Response("missing", { status: 404 });
			return new Response(object.body);
		},
	});
	endpoint = `http://127.0.0.1:${server.port}`;
	process.env.S3_PREFIX_TEST_KEY = "AKIDTEST";
	process.env.S3_PREFIX_TEST_SECRET = "secrettest";
});

afterAll(() => {
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	server.stop(true);
});

test("s3 prefix connector pages listings and appends only new objects", async () => {
	put("events/2026-11-01.csv", "id,kind\n1,open\n2,close\n");
	put("events/2026-11-02.jsonl", '{"id":3,"kind":"open"}\n');
	put("events/readme.txt", "ignored");
	put("other/x.csv", "id,kind\n99,nope\n");
	const listed = await listS3Objects(
		{ bucket: "bucket", endpoint, pageSize: 1 },
		"events/",
	);
	expect(listed.map((o) => o.key)).toEqual([
		"events/2026-11-01.csv",
		"events/2026-11-02.jsonl",
		"events/readme.txt",
	]);
	expect(listed[0].etag.startsWith('"')).toBe(true);

	const connector = createConnector({
		name: "s3 events",
		kind: "s3-prefix",
		config: {
			bucket: "bucket",
			prefix: "events/",
			endpoint,
			pageSize: 1,
			includeKey: true,
			accessKeyId: "env:S3_PREFIX_TEST_KEY",
			secretAccessKey: "env:S3_PREFIX_TEST_SECRET",
		},
	});
	if (!connector) throw new Error("connector was not created");
	const first = await sync(connector);
	expect(first.rowCount).toBe(3);
	expect(first.appended).toBe(false);
	expect(auth.at(-1)).toContain("Credential=AKIDTEST/");

	const idle = await sync(connector);
	expect(idle.rowCount).toBe(0);

	put("events/2026-11-03.csv", "id,kind\n4,open\n");
	const second = await sync(connector);
	expect(second.appended).toBe(true);
	expect(second.rowCount).toBe(1);
	const txns = transactions.filter((t) => t.datasetRid === first.datasetRid);
	expect(txns.map((t) => t.type)).toEqual(["SNAPSHOT", "APPEND"]);
	const preview = await previewRows(first.datasetRid, 10);
	expect(preview.rows.length).toBe(4);
	expect(connector.rowCount).toBe(4);

	put("events/2026-11-01.csv", "id,kind\n1,open\n");
	const rewritten = await sync(connector);
	expect(rewritten.appended).toBe(false);
	expect(rewritten.rowCount).toBe(3);
	expect((await previewRows(first.datasetRid, 10)).rows.length).toBe(3);
});

test("s3 prefix connector with incremental off always snapshots", async () => {
	put("full/a.csv", "n\n1\n");
	const connector = createConnector({
		name: "s3 full",
		kind: "s3-prefix",
		config: { bucket: "bucket", prefix: "full/", endpoint, incremental: false },
	});
	if (!connector) throw new Error("connector was not created");
	await sync(connector);
	put("full/b.csv", "n\n2\n");
	const second = await sync(connector);
	expect(second.appended).toBe(false);
	expect(second.rowCount).toBe(2);
});
