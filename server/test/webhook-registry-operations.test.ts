import { expect, test } from "bun:test";
import { kvGet } from "../db";
import service from "../services/webhook-registry";

const origin = "http://localhost/webhooks/api";
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`${origin}${path}`);
	const response = await service.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response;
};
const read = async (method: string, path: string, input?: unknown) => {
	const response = await call(method, path, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("webhook registry versions, configuration and lookups reflect persisted changes", async () => {
	const created = await read("POST", "/registry/v0", {
		name: "notify",
		url: "https://example.com/first",
		sourceRid: "source-a",
		requiredScopes: ["read:a", "read:a"],
		magrittePlugin: { id: "notify-plugin" },
	});
	const rid = created.rid;
	const other = await read("POST", "/registry/v0", { name: "other", sourceRid: "source-b", requiredScopes: ["read:b"] });
	expect(created.version).toBe(1);

	expect((await call("POST", `/registry/v0/${rid}/allow-webhook-usage-in-outbound-apps`)).status).toBe(204);
	expect((await call("POST", `/registry/v0/${rid}/api-name`, "notify-hook")).status).toBe(204);
	expect((await call("POST", `/registry/v0/${rid}/metadata`, { name: "post metadata" })).status).toBe(204);
	expect((await read("GET", `/registry/v0/${rid}/latest`)).metadata.name).toBe("post metadata");
	expect((await call("PUT", `/registry/v0/${rid}/metadata`, { name: "put metadata" })).status).toBe(204);
	const first = await read("GET", `/registry/v0/${rid}/latest`);
	expect(first.metadata.name).toBe("put metadata");
	expect(first.apiName).toBe("notify-hook");
	expect(first.allowWebhookUsageInOutboundApps).toBe(true);

	const bulk = await read("POST", "/registry/v0/bulk", { webhookRids: [rid, "absent"] });
	expect(Object.keys(bulk.webhooks)).toEqual([rid]);
	expect(bulk.webhooks[rid][0].definition.url).toBe("https://example.com/first");
	expect((await read("GET", `/registry/v0/bulk/${rid}`)).webhooks.map((webhook: { rid: string; version: number }) => [webhook.rid, webhook.version])).toEqual([[rid, 1]]);
	const internal = await read("GET", "/registry/v0/bulk/internal");
	expect(internal.webhooks[rid].apiName).toBe("notify-hook");
	expect(internal.webhooks[other.rid].definition.sourceRid).toBe("source-b");
	const located = await read("POST", "/registry/v0/locators", { locators: ["notify-hook", other.rid, "unknown"] });
	expect(Object.keys(located.locators)).toEqual(["notify-hook", other.rid]);
	expect(located.locators["notify-hook"].rid).toBe(rid);
	const plugins = await read("GET", "/registry/v0/plugins/magritte");
	expect(plugins.find((plugin: { webhookRid: string }) => plugin.webhookRid === rid).id).toBe("notify-plugin");
	expect(plugins.some((plugin: { webhookRid: string }) => plugin.webhookRid === other.rid)).toBe(false);
	expect((await read("POST", "/registry/v0/resolveRequiredScopes", { webhookRids: [rid, other.rid] })).scopes).toEqual(["read:a", "read:b"]);
	expect((await read("POST", "/registry/v0/resolveRequiredScopes", { webhookRids: [] })).scopes).toEqual([]);
	const sources = await read("PUT", "/registry/v0/webhooks-getRidsForSources", { sourceRids: ["source-a", "source-b", "absent"] });
	expect(sources.webhookRids).toEqual({ "source-a": [rid], "source-b": [other.rid], absent: [] });

	expect((await call("PUT", `/registry/v0/webhooks/${rid}/versions/1/outboundApplicationConfig`, { applicationRid: "app-a" })).status).toBe(204);
	expect((await read("GET", `/registry/v0/${rid}/version/1`)).outboundApplicationConfig).toEqual({ applicationRid: "app-a" });
	const functions = await read("PUT", `/registry/v0/webhooks/${rid}/functions`, { functionRid: "function-a" });
	expect(functions).toEqual({ rid: "function-a", published: false });
	expect(await read("PUT", `/registry/v0/webhooks/${rid}/functions/publish`, {})).toEqual({ rid: "function-a", published: true });
	expect((await read("PUT", "/registry/v0/webhooks/bulk/functionsRids", { webhookRids: [rid, other.rid] })).functionRids).toEqual({ [rid]: "function-a" });

	const second = await read("POST", `/registry/v0/${rid}`, { url: "https://example.com/second", sourceRid: "source-c", requiredScopes: ["write:c"] });
	expect(second.version).toBe(2);
	const history = await read("GET", `/registry/v0/bulk/${rid}`);
	expect(history.webhooks.map((webhook: { version: number; definition: { url: string } }) => [webhook.version, webhook.definition.url])).toEqual([[1, "https://example.com/first"], [2, "https://example.com/second"]]);
	expect((await read("GET", `/registry/v0/${rid}/version/1`)).definition.url).toBe("https://example.com/first");
	expect((await read("GET", `/registry/v0/${rid}/latest`)).definition.url).toBe("https://example.com/second");
	const latest = await read("PUT", "/registry/v0/webhooks-getLatestVersion", { webhookRids: [rid, other.rid, "absent"] });
	expect(latest.webhooksLatestVersions.map((webhook: { rid: string; version: number }) => [webhook.rid, webhook.version])).toEqual([[rid, 2], [other.rid, 1]]);
	const copy = await read("POST", `/registry/v0/${rid}/version/1/duplicate`);
	expect(copy.rid).not.toBe(rid);
	expect(copy.version).toBe(1);
	expect(copy.definition.url).toBe("https://example.com/first");

	const stored = await kvGet<{ entries: Array<[string, { versions: unknown[]; metadata: { name: string } }]> }>("webhook-registry", "webhooks");
	const persisted = new Map(stored?.entries);
	expect(persisted.get(rid)?.versions).toHaveLength(2);
	expect(persisted.get(rid)?.metadata.name).toBe("put metadata");
	expect(persisted.has(copy.rid)).toBe(true);

	expect((await call("DELETE", `/registry/v0/${rid}`)).status).toBe(204);
	expect((await call("GET", `/registry/v0/${rid}/latest`)).status).toBe(404);
	expect((await read("GET", "/registry/v0/bulk/internal")).webhooks[rid]).toBeUndefined();
	expect((await call("DELETE", `/registry/v0/${other.rid}`)).status).toBe(204);
	expect((await call("DELETE", `/registry/v0/${copy.rid}`)).status).toBe(204);
	const remaining = await kvGet<{ entries: Array<[string, unknown]> }>("webhook-registry", "webhooks");
	const remainingRids = new Map(remaining?.entries);
	for (const deletedRid of [rid, other.rid, copy.rid]) expect(remainingRids.has(deletedRid)).toBe(false);
});
