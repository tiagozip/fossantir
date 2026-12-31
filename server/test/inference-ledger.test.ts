import { expect, test } from "bun:test";
import { byRid, files, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { recordInference } from "../services/inference-ledger";

await loadServices();
const call = async (path: string, method: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
};

test("ledger creates a marked history dataset and toggles writes", async () => {
	const deployment = await call("/foundry-ml-live/api/liveDeployments", "POST", { name: "ledger test" });
	const rid = deployment.data.liveDeploymentRid;
	const name = `history-${crypto.randomUUID()}`;
	const created = await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/createAndSet`, "POST", { ledgerName: name, parentFolderRid: "ri.compass.main.folder.root", securityMarkings: [] });
	expect(created).toMatchObject({ status: 200 });
	const dataset = created.data.bufferDatasetRid;
	expect(byRid(dataset)?.name).toBe(name);
	expect((await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/details`, "GET")).data).toEqual({ bufferDatasetRid: dataset, enabled: true });
	await recordInference(rid, { a: 1 }, { prediction: 3 });
	expect(transactions.filter((t) => t.datasetRid === dataset)).toHaveLength(1);
	expect(JSON.parse(files.find((f) => f.datasetRid === dataset)?.content as string).output).toBe('{"prediction":3}');
	expect((await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/disable`, "PUT")).status).toBe(204);
	expect((await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/details`, "GET")).data.enabled).toBe(false);
	await recordInference(rid, { a: 2 }, { prediction: 4 });
	expect(transactions.filter((t) => t.datasetRid === dataset)).toHaveLength(1);
	expect((await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/enable`, "PUT")).status).toBe(204);
	await recordInference(rid, { a: 3 }, { prediction: 5 });
	expect(transactions.filter((t) => t.datasetRid === dataset)).toHaveLength(2);
	expect((await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/remove`, "DELETE")).status).toBe(204);
	expect((await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/details`, "GET")).data).toBeNull();
	expect(byRid(dataset)?.name).toBe(name);
	expect((await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/enable`, "PUT")).status).toBe(404);
});
