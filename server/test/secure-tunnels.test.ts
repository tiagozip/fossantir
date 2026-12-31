import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("secure tunnels persist and filter clusters and nodes, rotate tokens and cascade deletion", async () => {
	const first = await call("POST", "/secure-tunnels/v2/cluster", { name: "East", environmentId: "prod" });
	expect(first.status).toBe(200);
	const a = await first.json();
	const b = await (await call("POST", "/secure-tunnels/v2/cluster", { name: "West", environmentId: "dev" })).json();
	expect(a.rid).not.toBe(b.rid);
	const page = await (await call("POST", "/secure-tunnels/cluster/list", { pageSize: 1 })).json();
	expect(page.clusters).toHaveLength(1);
	expect(page.nextPageToken).toBe("1");
	const filtered = await (await call("POST", "/secure-tunnels/cluster/list", { environmentId: "prod" })).json();
	expect(filtered.clusters.map((value: { rid: string }) => value.rid)).toEqual([a.rid]);
	expect((await call("POST", "/secure-tunnels/v2/node", { clusterRid: "missing" })).status).toBe(404);
	const node = await (await call("POST", "/secure-tunnels/v2/node", { clusterRid: a.rid, host: "one" })).json();
	const patchedCluster = await (await call("POST", "/secure-tunnels/v2/cluster/patch", { clusterRid: a.rid, patch: { name: "Central" } })).json();
	expect(patchedCluster.name).toBe("Central");
	const patchedNode = await (await call("POST", "/secure-tunnels/v2/node/patch", { nodeRid: node.rid, patch: { host: "two" } })).json();
	expect(patchedNode.host).toBe("two");
	const clusters = (await (await call("POST", "/secure-tunnels/cluster/bulk-get", { clusterRids: [a.rid, b.rid, "missing"] })).json()).clusters;
	expect(Object.keys(clusters).sort()).toEqual([a.rid, b.rid].sort());
	expect(clusters[a.rid].name).toBe("Central");
	const nodes = (await (await call("POST", "/secure-tunnels/node/bulk-get", { nodeRids: [node.rid] })).json()).nodes;
	expect(nodes[node.rid].host).toBe("two");
	expect((await call("GET", "/secure-tunnels/token/refresh")).status).toBe(404);
	const issued = await (await call("POST", "/secure-tunnels/token", { label: "worker" })).json();
	expect(issued.token).toBeTruthy();
	const rotated = await (await call("GET", "/secure-tunnels/token/refresh")).json();
	expect(rotated.token).not.toBe(issued.token);
	expect(rotated.tokenRid).toBe(issued.tokenRid);
	expect((await call("POST", "/secure-tunnels/token/revoke", { tokenRids: [issued.tokenRid] })).status).toBe(200);
	expect((await call("GET", "/secure-tunnels/token/refresh")).status).toBe(404);
	expect((await call("POST", "/secure-tunnels/cluster/delete", { clusterRid: a.rid })).status).toBe(200);
	const after = (await (await call("POST", "/secure-tunnels/node/bulk-get", { nodeRids: [node.rid] })).json()).nodes;
	expect(after).toEqual({});
	const remaining = (await (await call("POST", "/secure-tunnels/cluster/list")).json()).clusters;
	expect(remaining.map((item: { rid: string }) => item.rid)).toEqual([b.rid]);
	const second = await (await call("POST", "/secure-tunnels/v2/node", { clusterRid: b.rid, host: "three" })).json();
	expect((await call("POST", "/secure-tunnels/node/delete", { nodeRid: second.rid })).status).toBe(200);
	expect((await (await call("POST", "/secure-tunnels/node/bulk-get", { nodeRids: [second.rid] })).json()).nodes).toEqual({});
});
