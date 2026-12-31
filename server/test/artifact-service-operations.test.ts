import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, data?: object) => {
	const url = new URL(`http://localhost/quiver/api${path}`);
	const response = await dispatch(new Request(url, { method, body: data && JSON.stringify(data) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("register artifacts in the configured namespace, search, load and delete selectively", async () => {
	const namespaceRid = "ri.artifact.main.namespace.ops009";
	const settings = await kvGet<object>("artifact-service", "settings");
	await kvSet("artifact-service", "settings", { ...settings, namespaceRid, localSystemId: "ops009" });
	try {
		const id = `ri.quiver.main.artifact.${crypto.randomUUID()}`;
		const peer = `ri.quiver.main.artifact.${crypto.randomUUID()}`;
		expect((await call("POST", "/artifact/store_many", { artifacts: [{ id, name: "Ops009 forecast" }, { id: peer, name: "Ops009 peer" }] })).status).toBe(204);
		expect(await (await call("GET", "/artifact/namespace")).json()).toBe(namespaceRid);
		expect(await (await call("GET", `/artifact/local_system?namespaceRid=${namespaceRid}`)).json()).toMatchObject({ id: "ops009", namespaces: [namespaceRid] });
		expect((await call("PUT", "/artifact/add-namespace", [id])).status).toBe(204);
		const loaded = await (await call("PUT", "/artifact/load_many", [id, peer, "missing"])).json();
		expect(Object.keys(loaded.artifacts)).toEqual([id, peer]);
		expect(loaded.artifacts[id].data.security.mandatorySecurity2.namespace).toBe(namespaceRid);
		expect(loaded.artifacts[peer].data.security).toBeUndefined();
		const search = () => call("PUT", "/artifact/search", { query: "Ops009 forecast" }).then(r => r.json());
		expect((await search()).artifacts.map((row: {id: string}) => row.id)).toEqual([id]);
		expect((await call("POST", "/artifact/hard_delete", [id])).status).toBe(204);
		expect((await search()).artifacts).toEqual([]);
		expect((await call("GET", `/artifact/load/${peer}`)).status).toBe(200);
		expect((await call("POST", "/artifact/hard_delete_peer", [peer])).status).toBe(204);
		expect(await (await call("PUT", "/artifact/load_many", [id, peer])).json()).toEqual({ artifacts: {} });
	} finally {
		await kvSet("artifact-service", "settings", settings ?? {});
	}
});

test("updating a Quiver header changes the metadata of subsequent publishes", async () => {
	const base = "/artifacts/v1";
	const { id } = await (await call("POST", base, { name: "Ops009 header", metadata: { type: "DASHBOARD" } })).json();
	const headerPath = `/artifacts/v1/${id}/header`;
	const metadata = { type: "functionMetadataV2", functionMetadataV2: {} };
	expect((await call("PUT", headerPath, { metadata, visibility: "NORMAL" })).status).toBe(204);
	const stored = await kvGet<{ artifactHeaders: Record<string, unknown> }>("quiver", "data");
	expect(stored?.artifactHeaders[id]).toMatchObject({ metadata, visibility: "NORMAL" });
	expect((await call("POST", `${base}/${id}/publish`, { value: { type: "dashboardArtifactValue" } })).status).toBe(200);
	expect((await (await call("GET", `${base}/${id}`)).json()).artifact.metadata).toEqual(metadata);
});
