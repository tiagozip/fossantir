import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

test("source-store v2 patches and bulk indexes reflect the source registry", async () => {
	const sourceId = (await call("POST", "/source-store/source/v3", { name: "v2-test", source: { type: "postgres" } })).data as string;
	const otherId = (await call("POST", "/source-store/source/v3", {
		name: "v2-other",
		source: { type: "postgres", serverCertificateBundles: ["bundle-y"], vaultEntries: { "vault-z": { label: "other" } } },
	})).data as string;
	const agentId = (await call("POST", "/agents", { name: "v2-agent" })).data.rid as string;
	await call("PUT", `/sources/${sourceId}/agents`, [agentId]);
	const config = { type: "postgres", oauth2Metadata: { clientId: "client-x" }, clientCertificates: ["cert-x"], serverCertificateBundles: ["bundle-x"], vaultEntries: { "vault-x": { rid: "vault-x", label: "secret-x" } } };
	expect((await call("PUT", `/source-store/v2/sources/${sourceId}`, { patchSourceConfigRequest: { updatedSourceConfig: config }, patchRuntimePlatformRequest: { type: "patchCloudRuntimePlatform", patchCloudRuntimePlatform: { region: "west" } } })).status).toBe(200);
	expect((await call("GET", `/source-store/v2/source/${sourceId}/config`)).data).toEqual(config);
	expect((await kvGet<{ rid: string; config: unknown }[]>("magritte-coordinator", "sources"))?.find((source) => source.rid === sourceId)?.config).toEqual(config);
	expect((await call("GET", `/source-store/v2/source/${sourceId}/runtimePlatform`)).data.cloud.region).toBe("west");
	await call("PUT", `/source-store/v2/sources/${sourceId}`, { patchRuntimePlatformRequest: { type: "changeCloudToAgentRuntimePlatform", changeCloudToAgentRuntimePlatform: { cluster: "edge-1" } } });
	expect((await call("GET", `/source-store/v2/source/${sourceId}/runtimePlatform`)).data).toEqual({ type: "agent", agent: { cluster: "edge-1" } });
	await call("PUT", `/source-store/v2/sources/${sourceId}`, { patchRuntimePlatformRequest: { type: "changeAgentToCloudRuntimePlatform", changeAgentToCloudRuntimePlatform: { region: "west" } } });
	expect((await call("GET", `/source-store/v2/source/${sourceId}/runtimePlatform`)).data).toEqual({ type: "cloud", cloud: { region: "west" } });
	expect((await call("POST", "/source-store/v2/sources/config/bulk", [sourceId])).data[sourceId]).toEqual(config);
	expect((await call("POST", "/source-store/v2/sources/runtime-platform/bulk", [sourceId])).data[sourceId].cloud.region).toBe("west");
	expect((await call("PUT", "/source-store/v2/sources/oauth2-metadata/bulk", ["missing-source", sourceId])).data).toEqual({ [sourceId]: { clientId: "client-x" } });
	await call("PUT", `/source-store/v2/sources/${sourceId}`, { patchSourceConfigRequest: { updatedSourceConfig: { ...config, oauth2Metadata: { clientId: "client-y" } } } });
	expect((await call("PUT", "/source-store/v2/sources/oauth2-metadata/bulk", [sourceId])).data[sourceId]).toEqual({ clientId: "client-y" });
	expect((await call("POST", "/source-store/v2/sources/agents/bulk", [agentId])).data[agentId]).toContain(sourceId);
	expect((await call("PUT", "/source-store/v2/sources/by-client-certificates", ["cert-x"])).data["cert-x"]).toContain(sourceId);
	expect(await call("PUT", "/source-store/v2/sources/by-server-certificate-bundles", ["bundle-x", "bundle-y", "missing-bundle"])).toEqual({
		status: 200,
		data: { "bundle-x": [sourceId], "bundle-y": [otherId], "missing-bundle": [] },
	});
	expect(await call("POST", "/source-store/v2/sources/by-vault-entries", ["vault-x", "vault-z", "missing-entry"])).toEqual({
		status: 200,
		data: { "vault-x": [sourceId], "vault-z": [otherId], "missing-entry": [] },
	});
	expect(await call("POST", "/source-store/v2/sources/vault-entries/bulk", [sourceId, otherId, "missing-source"])).toEqual({
		status: 200,
		data: { [sourceId]: config.vaultEntries, [otherId]: { "vault-z": { label: "other" } } },
	});
	await call("PUT", `/source-store/v2/sources/${sourceId}`, { patchVaultEntriesRequest: { removedVaultEntries: ["vault-x"], updatedVaultEntries: { "vault-y": { label: "new" } } } });
	expect((await call("POST", "/source-store/v2/sources/vault-entries/bulk", [sourceId])).data[sourceId]).toEqual({ "vault-y": { label: "new" } });
	expect((await call("POST", "/source-store/v2/sources/by-vault-entries", ["vault-x", "vault-y"])).data).toEqual({ "vault-x": [], "vault-y": [sourceId] });
	await call("DELETE", `/sources/${sourceId}`);
	expect((await call("PUT", "/source-store/v2/sources/by-server-certificate-bundles", ["bundle-x", "bundle-y"])).data).toEqual({ "bundle-x": [], "bundle-y": [otherId] });
	await call("DELETE", `/sources/${otherId}`);
	expect((await call("GET", `/source-store/v2/source/${sourceId}/config`)).status).toBe(404);
	expect((await call("GET", `/source-store/v2/source/${sourceId}/runtimePlatform`)).status).toBe(404);
	expect((await call("PUT", `/source-store/v2/sources/${sourceId}`, { patchSourceConfigRequest: { updatedSourceConfig: config } })).status).toBe(404);
	await call("DELETE", `/agents/${agentId}`);
});

test("source-store v2 hides configuration derived data from users who do not own the source", async () => {
	const sourceId = (await call("POST", "/source-store/source/v3", { name: "v2-private", source: { type: "postgres" } })).data as string;
	const config = { type: "postgres", oauth2Metadata: { clientId: "private-client" } };
	expect((await call("PUT", `/source-store/v2/sources/${sourceId}`, { patchSourceConfigRequest: { updatedSourceConfig: config } })).status).toBe(200);
	const outsider = <T>(run: () => Promise<T>) => userContext.run({ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false }, run);
	expect((await outsider(() => call("PUT", "/source-store/v2/sources/oauth2-metadata/bulk", [sourceId]))).data).toEqual({});
	expect((await outsider(() => call("GET", `/source-store/v2/source/${sourceId}/config`))).status).toBe(403);
	expect((await outsider(() => call("PUT", `/source-store/v2/sources/${sourceId}`, { patchSourceConfigRequest: { updatedSourceConfig: {} } }))).status).toBe(403);
	expect((await call("PUT", "/source-store/v2/sources/oauth2-metadata/bulk", [sourceId])).data).toEqual({ [sourceId]: { clientId: "private-client" } });
});
