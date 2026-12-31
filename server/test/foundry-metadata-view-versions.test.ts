import { expect, test } from "bun:test";
import { migrate } from "../db";
import { transactions } from "../lib/store";
import metadata from "../services/foundry-metadata";

await migrate();

const call = async (path: string, method = "GET", body: unknown = {}) => {
	const url = new URL(`http://localhost/foundry-metadata/api/metadata/datasets/${path}`);
	const response = await metadata.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.status === 204 ? undefined : response.json();
};

const seed = () => {
	const id = crypto.randomUUID();
	const rid = `ri.foundry.main.dataset.view-versions-${id}`;
	const [older, newer] = ["a", "b"].map((name) => `ri.foundry.main.transaction.${name}-${id}`);
	for (const [index, transactionRid] of [older, newer].entries()) {
		const at = new Date(Date.UTC(2026, 0, index + 1)).toISOString();
		transactions.push({ rid: transactionRid, datasetRid: rid, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", startedAt: at, closedAt: at });
	}
	return { base: `${rid}/branches/master/view`, older, newer };
};

test("writing metadata on an older view leaves the current view alone", async () => {
	const { base, older, newer } = seed();
	await call(`${base}/namespace/notes`, "POST", { text: "current" });
	await call(`${base}/namespace/notes?endTransactionRid=${older}`, "POST", { text: "historic" });
	expect(await call(`${base}/namespace/notes`)).toEqual({ text: "current" });
	expect(await call(`${base}/namespace/notes?endTransactionRid=${newer}`)).toEqual({ text: "current" });
	expect(await call(`${base}/namespace/notes?endTransactionRid=${older}`)).toEqual({ text: "historic" });
});

test("the latest version id loads the metadata it names whatever the key order", async () => {
	const { base, newer } = seed();
	const value = { zebraStripes: 1, a: { description: "x", b: 2 } };
	await call(`${base}/namespace/notes`, "POST", value);
	const { versionId } = await call(`${base}/${newer}/latestid`);
	expect(await call(`${base}/namespace/notes?versionId=${versionId}`)).toEqual(value);
});

test("deleting the current version restores the version before it", async () => {
	const { base, newer } = seed();
	const write = async (text: string) => {
		await call(`${base}/namespace/notes`, "POST", { text });
		return (await call(`${base}/${newer}/latestid`)).versionId;
	};
	const first = await write("one");
	const second = await write("two");
	await call(`${base}/version/${second}`, "DELETE");
	expect(await call(`${base}/namespace/notes`)).toEqual({ text: "one" });
	expect((await call(`${base}/${newer}/latestid`)).versionId).toBe(first);
	await call(`${base}/version/${first}`, "DELETE");
	expect(await call(base)).toEqual({});
});
