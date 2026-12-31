import { beforeAll, expect, test } from "bun:test";
import { now, resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

beforeAll(loadServices);

const base = "/webhooks/api/registry/v0";
const spec = { inputs: [], outputs: [{ name: "status" }] };

test("registry webhooks answer with the shapes the client iterates", async () => {
	const owner = await newUser("webhook-owner");
	const read = async (method: string, path: string, data?: unknown) => {
		const response = await call(owner, method, `${base}${path}`, data);
		expect(response.status).toBe(200);
		return response.json();
	};
	const apiName = `hook${crypto.randomUUID().slice(0, 8)}`;
	const created = await read("POST", "", { name: "Notify", description: "Tells ops", spec, executionPolicy: {}, apiName });
	const { webhookRid } = created;
	expect(webhookRid).toStartWith("ri.webhooks.main.webhook.");
	expect(created.apiName).toBe(apiName);
	expect((await read("POST", `/${webhookRid}`, { spec })).version).toBe(2);

	const latest = await read("PUT", "/webhooks-getLatestVersion", { webhookRids: [webhookRid] });
	expect(latest.webhooksLatestVersions).toHaveLength(1);
	expect(latest.webhooksLatestVersions[0]).toMatchObject({ version: 2, metadata: { rid: webhookRid, name: "Notify", description: "Tells ops" } });

	const all = await read("POST", "/bulk", { onlyLatestVersion: true });
	expect(all.webhooks[webhookRid]).toHaveLength(1);
	expect(all.webhooks[webhookRid][0]).toMatchObject({ version: 2, metadata: { rid: webhookRid, name: "Notify" } });
	expect((await read("POST", "/bulk", { webhookRids: [webhookRid] })).webhooks[webhookRid].map((item: { version: number }) => item.version)).toEqual([1, 2]);
	expect((await read("GET", `/${webhookRid}/version/2`)).definition.spec.outputs).toEqual(spec.outputs);

	const copy = await read("POST", `/${webhookRid}/version/1/duplicate`);
	expect(copy.webhookRid).not.toBe(webhookRid);
	expect(copy.metadata.rid).toBe(copy.webhookRid);
	expect(copy.version).toBe(1);
	await call(owner, "DELETE", `${base}/${webhookRid}`);
	await call(owner, "DELETE", `${base}/${copy.webhookRid}`);
});

test("registry webhooks of another user cannot be read, listed or duplicated", async () => {
	const owner = await newUser("webhook-owner");
	const other = await newUser("webhook-other");
	const apiName = `hook${crypto.randomUUID().slice(0, 8)}`;
	const sourceRid = `ri.magritte..source.${crypto.randomUUID()}`;
	const created = await (await call(owner, "POST", base, { name: "Private", spec: { header: "private-header" }, apiName, sourceRid, requiredScopes: [apiName], magrittePlugin: { id: apiName } })).json();
	const rid = created.rid;
	await call(owner, "PUT", `${base}/webhooks/${rid}/functions`, { functionRid: "ri.function-registry.main.function.private" });
	for (const [method, path] of [["GET", `/${rid}/latest`], ["GET", `/${rid}/version/1`], ["GET", `/bulk/${rid}`], ["POST", `/${rid}/version/1/duplicate`]])
		expect([path, (await call(other, method, `${base}${path}`)).status]).toEqual([path, 403]);
	const lists: [string, string, unknown][] = [
		["POST", "/bulk", { webhookRids: [rid] }],
		["POST", "/bulk", { onlyLatestVersion: true }],
		["GET", "/bulk/internal", undefined],
		["PUT", "/webhooks-getLatestVersion", { webhookRids: [rid] }],
		["PUT", "/webhooks-getRidsForSources", { sourceRids: [sourceRid] }],
		["POST", "/locators", { locators: [apiName] }],
		["GET", "/plugins/magritte", undefined],
		["POST", "/resolveRequiredScopes", { webhookRids: [rid] }],
		["PUT", "/webhooks/bulk/functionsRids", { webhookRids: [rid] }],
	];
	for (const [method, path, data] of lists) {
		const seen = await (await call(other, method, `${base}${path}`, data)).text();
		expect([path, seen.includes(rid) || seen.includes(apiName)]).toEqual([path, false]);
		const own = await (await call(owner, method, `${base}${path}`, data)).text();
		expect([path, own.includes(rid) || own.includes(apiName)]).toEqual([path, true]);
	}
	await call(owner, "DELETE", `${base}/${rid}`);
});

test("registry webhooks of a readable source stay readable but not editable for colleagues", async () => {
	const owner = await newUser("webhook-owner");
	const colleague = await newUser("webhook-colleague");
	const folder = { rid: `ri.compass.main.folder.${crypto.randomUUID()}`, name: "Webhook sources", type: "compass-project" as const, parent: null, createdBy: owner.id, createdAt: now(), updatedAt: now() };
	resources.push(folder);
	const sourceRid = await (await call(owner, "POST", "/magritte-coordinator/api/source-store/source/v3", { name: "Shared", parentRid: folder.rid, source: { type: "magritte-rest-v2" } })).json();
	const { rid } = await (await call(owner, "POST", base, { name: "Shared", spec, sourceRid })).json();
	expect((await call(colleague, "GET", `${base}/${rid}/latest`)).status).toBe(200);
	const latest = await (await call(colleague, "PUT", `${base}/webhooks-getLatestVersion`, { webhookRids: [rid] })).json();
	expect(latest.webhooksLatestVersions).toHaveLength(1);
	expect((await call(colleague, "POST", `${base}/${rid}`, { spec })).status).toBe(403);
	expect((await call(colleague, "DELETE", `${base}/${rid}`)).status).toBe(403);
	expect((await call(owner, "DELETE", `${base}/${rid}`)).status).toBe(204);
	resources.splice(resources.indexOf(folder), 1);
});
