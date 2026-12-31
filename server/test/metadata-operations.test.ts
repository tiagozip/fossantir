import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import metadata, { datasetMetadata } from "../services/dataset-metadata";

registerExtraSeed();
const rid = "ri.foundry.main.dataset.orders";
const txn = crypto.randomUUID();
const dataset = `/foundry-metadata/api/metadata/datasets/${rid}`;
const transaction = `/foundry-metadata/api/metadata/datasets/${rid}/transactions/${txn}`;
const v2txn = `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}`;

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await metadata.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	expect(response?.status).toBeGreaterThanOrEqual(200);
	expect(response?.status).toBeLessThan(300);
	return response!.status === 204 ? undefined : response!.json();
};

test("legacy and v2 dataset metadata retain versions and publish events", async () => {
	const namespace = `test-${crypto.randomUUID()}`;
	const before = await call("GET", "/foundry-metadata/api/metadata/events/offset");
	const first = await call("POST", dataset, { [namespace]: { value: 1 } });
	const second = await call("POST", dataset, { [namespace]: { value: 2 } });
	expect((await call("GET", dataset))[namespace]).toEqual({ value: 2 });
	expect((await call("GET", `${dataset}?versionId=${first.versionId}`))[namespace]).toEqual({ value: 1 });
	expect((await call("GET", `/foundry-metadata/api/metadata/datasets/${rid}/all`)).some((r: any) => r.versionId === second.versionId)).toBe(true);
	expect((await call("GET", `/foundry-metadata/api/metadata/v2/datasets/${rid}/all`)).some((r: any) => r.versionId === first.versionId)).toBe(true);
	const events = await call("GET", `/foundry-metadata/api/metadata/events?pageToken=${before}&types=METADATA_UPDATED`);
	expect(events.events.some((e: any) => e.datasetRid === rid && e.versionId === second.versionId)).toBe(true);
	expect(await call("GET", "/foundry-metadata/api/metadata/events/offset")).toBeGreaterThan(before);
	await call("DELETE", `/foundry-metadata/api/metadata/datasets/${rid}/version/${second.versionId}`);
	datasetMetadata.clear();
	expect((await call("GET", dataset))[namespace]).toEqual({ value: 1 });
	await call("DELETE", `/foundry-metadata/api/metadata/datasets/${rid}/version/missing-version`);
	expect((await call("GET", dataset))[namespace]).toEqual({ value: 1 });
});

test("transaction namespaces, revisions and selective deletes share persisted state", async () => {
	const first = await call("POST", transaction, { alpha: { a: 1 }, beta: { b: 2 }, gamma: { c: 3 } });
	expect(await call("GET", transaction)).toEqual({ alpha: { a: 1 }, beta: { b: 2 }, gamma: { c: 3 } });
	expect(await call("GET", v2txn)).toEqual(await call("GET", transaction));
	await call("POST", `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}/namespace/alpha`, { a: 4 });
	expect(await call("GET", `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}/namespace/alpha`)).toEqual({ a: 4 });
	expect(await call("GET", `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}/namespace/alpha?versionId=${first.versionId}`)).toEqual({ a: 1 });
	expect((await call("GET", `/foundry-metadata/api/metadata/datasets/${rid}/transactions/${txn}/all`)).length).toBe(2);
	expect((await call("GET", `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}/all`)).length).toBe(2);
	await call("DELETE", `/foundry-metadata/api/metadata/datasets/${rid}/transactions/${txn}/namespaces`, ["beta"]);
	expect(await call("GET", transaction)).toEqual({ alpha: { a: 4 }, gamma: { c: 3 } });
	await call("POST", `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}/namespace/delta`, { d: 5 });
	const page1 = await call("DELETE", `/foundry-metadata/api/metadata/datasets/${rid}/transactions/${txn}/namespaces/paged`, {
		namespaces: ["gamma", "delta"],
		pageSize: 1,
	});
	expect(page1).toEqual({ nextPageToken: "1" });
	expect(await call("GET", transaction)).toEqual({ alpha: { a: 4 }, delta: { d: 5 } });
	const page2 = await call("DELETE", `/foundry-metadata/api/metadata/datasets/${rid}/transactions/${txn}/namespaces/paged`, {
		namespaces: ["gamma", "delta"],
		pageSize: 1,
		pageToken: page1.nextPageToken,
	});
	expect(page2).toEqual({ nextPageToken: null });
	expect(await call("GET", transaction)).toEqual({ alpha: { a: 4 } });
	const versions = await call("GET", `/foundry-metadata/api/metadata/datasets/${rid}/transactions/${txn}/all`);
	const current = versions.at(-1).versionId;
	await call("DELETE", `/foundry-metadata/api/metadata/datasets/${rid}/transactions/${txn}/version/${current}`);
	expect(await call("GET", transaction)).toEqual({ alpha: { a: 4 }, delta: { d: 5 } });
	await call("DELETE", `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}/all`);
	expect(await call("GET", transaction)).toEqual({});
	expect(await call("GET", `/foundry-metadata/api/metadata/v2/datasets/${rid}/transactions/${txn}/all`)).toEqual([]);
});
