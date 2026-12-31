import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { claim } from "../lib/access";
import { putCredential } from "../lib/credentials";
import { fallbackUser, userContext } from "../lib/current-user";
import service from "../services/magritte-coordinator";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

test("source-store lifecycle, secret resolution, agent assignments and bulk queries", async () => {
	const namespaceRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	expect((await call("PUT", `/source-store/namespaces/${namespaceRid}/checkSourceApiName`, { apiName: "erp_prod" })).data).toBe(true);
	expect((await call("PUT", `/source-store/namespaces/${namespaceRid}/checkSourceApiName`, { apiName: "123-bad" })).status).toBe(400);

	expect((await call("GET", "/source-store/source/checkCanAddSource")).data).toEqual({ canAddSource: true });
	await kvSet("magritte-coordinator", "source-limits", { maxSources: 0 });
	expect((await call("GET", "/source-store/source/checkCanAddSource")).data).toEqual({ canAddSource: false });
	await kvSet("magritte-coordinator", "source-limits", { maxSources: 1000 });

	const secretId = `src-secret-${crypto.randomUUID()}`;
	await putCredential("connections", secretId, "top-secret-token");
	const sourceId = (await call("POST", "/source-store/source/v2", {
		name: "sap-erp",
		description: "initial description",
		parentRid: namespaceRid,
		source: { type: "custom-erp", password: `cred:connections/${secretId}`, egressPolicies: ["egress-1"] },
	})).data as string;
	expect(sourceId).toStartWith("ri.magritte.main.source.");

	expect((await call("PUT", `/source-store/source/${sourceId}/api-name`, "erp_prod")).status).toBe(200);
	expect((await call("PUT", `/source-store/namespaces/${namespaceRid}/checkSourceApiName`, "erp_prod")).data).toBe(false);
	expect((await call("PUT", `/source-store/namespaces/${namespaceRid}-other/checkSourceApiName`, "erp_prod")).data).toBe(true);
	expect((await call("POST", "/source-store/sources/api-names/bulk", [sourceId])).data[sourceId]).toBe("erp_prod");

	expect((await call("GET", `/source-store/source/${sourceId}/description`)).data.description).toBe("initial description");
	await call("PUT", `/source-store/source/${sourceId}/description`, "updated description");
	expect((await call("GET", `/source-store/source/${sourceId}/description`)).data.description).toBe("updated description");
	expect((await call("GET", "/source-store/sources/descriptions")).data[sourceId].description).toBe("updated description");
	expect((await call("POST", "/source-store/sources/description/bulk", [sourceId])).data[sourceId].description).toBe("updated description");

	await call("PUT", `/source-store/source/${sourceId}/display-options`, { color: "blue" });
	expect((await call("POST", "/source-store/sources/metadata", [sourceId])).data[sourceId].displayOptions).toEqual({ color: "blue" });

	expect((await call("GET", `/source-store/source/${sourceId}/config`)).data.source.password).toBe(`cred:connections/${secretId}`);
	expect((await call("POST", `/source-store/source/${sourceId}/v2/getSourceConfigWithPlaintextSecretValues`, {})).data.source.password).toBe("top-secret-token");
	await call("PUT", `/source-store/source/${sourceId}/config`, { source: { type: "custom-erp", host: "erp.internal", egressPolicies: ["egress-1", "egress-2"] } });
	expect((await call("GET", "/source-store/sources")).data[sourceId].source.host).toBe("erp.internal");
	expect((await call("POST", "/source-store/sources/config/bulk", [sourceId])).data[sourceId].source.host).toBe("erp.internal");
	expect((await call("POST", "/source-store/sources/egress-policies", ["egress-2"])).data["egress-2"]).toContain(sourceId);
	expect((await call("GET", "/source-store/sources/types")).data["custom-erp"].name).toBe("custom-erp");

	await call("PUT", `/source-store/source/${sourceId}/runtimePlatform`, { type: "cloud", cloud: { region: "eu-west", agentRids: ["agent-1"] } });
	expect((await call("GET", `/source-store/source/${sourceId}/runtimePlatform/v2`)).data.cloud.region).toBe("eu-west");
	expect((await call("GET", `/source-store/source/${sourceId}/agent`)).data).toBe("agent-1");
	expect((await call("GET", `/source-store/source/${sourceId}/agents/pcloud`)).data).toEqual(["agent-1"]);
	expect((await call("POST", "/source-store/sources/agents/pcloud/bulk", [sourceId])).data[sourceId]).toEqual(["agent-1"]);
	expect((await call("GET", `/source-store/source/${sourceId}/config/agent-1`)).data.source.host).toBe("erp.internal");
	expect((await call("GET", `/source-store/source/${sourceId}/config/agent-unassigned`)).status).toBe(403);

	expect((await call("POST", "/source-store/source/agent/extend", { [sourceId]: ["agent-2"], "missing-source": ["agent-3"] })).status).toBe(404);
	expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["agent-1"]);
	expect((await call("POST", "/source-store/source/agent/extend", { [sourceId]: ["agent-2", 42] })).status).toBe(400);
	expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["agent-1"]);
	await call("POST", "/source-store/source/agent/extend", { [sourceId]: ["agent-2", "agent-2"] });
	expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["agent-1", "agent-2"]);
	expect((await call("POST", "/source-store/sources/agents", ["agent-2"])).data["agent-2"]).toContain(sourceId);
	expect((await call("POST", "/source-store/sources/agents/bulk", [sourceId])).data[sourceId]).toEqual(["agent-1", "agent-2"]);

	await call("POST", `/source-store/source/${sourceId}/runtimePlatform/update`, { type: "changeCloudToAgentRuntimePlatform", changeCloudToAgentRuntimePlatform: { cluster: "onprem" } });
	expect((await call("GET", `/source-store/source/${sourceId}/runtimePlatform/v2`)).data.type).toBe("agent");
	expect((await call("GET", `/source-store/source/${sourceId}/agents/pcloud`)).data).toEqual([]);

	await call("DELETE", `/source-store/source/${sourceId}/agent/agent-1`);
	expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["agent-2"]);

	await call("PUT", `/source-store/source/${sourceId}`, { name: "sap-renamed", description: "final", source: { type: "postgres", host: "db.internal" } });
	expect((await call("GET", `/source-store/source/${sourceId}/description`)).data.description).toBe("final");
	expect((await call("GET", `/source-store/source/${sourceId}/config`)).data.source.host).toBe("db.internal");
	const persisted = await kvGet<{ rid: string; name: string; config: { host: string }; agentRids: string[] }[]>("magritte-coordinator", "sources");
	expect(persisted?.find((source) => source.rid === sourceId)).toMatchObject({
		name: "sap-renamed",
		description: "final",
		apiName: "erp_prod",
		displayOptions: { color: "blue" },
		runtimePlatform: { type: "agent", agent: { cluster: "onprem" } },
		config: { host: "db.internal" },
		agentRids: ["agent-2"],
	});
	expect((await call("POST", "/source-store/sources/config/bulk", ["missing-source"])).data).toEqual({});
	expect((await call("POST", "/source-store/sources/egress-policies", ["missing-policy"])).data).toEqual({ "missing-policy": [] });
	const otherId = (await call("POST", "/source-store/source/v2", { name: "other", parentRid: namespaceRid })).data as string;
	expect((await call("PUT", `/source-store/source/${otherId}/api-name`, "erp_prod")).status).toBe(409);
	await call("DELETE", `/source-store/source/${otherId}`);

	expect((await call("DELETE", `/source-store/source/${sourceId}`)).status).toBe(200);
	expect((await kvGet<{ rid: string }[]>("magritte-coordinator", "sources"))?.some((source) => source.rid === sourceId)).toBe(false);
	expect((await call("GET", `/source-store/source/${sourceId}/config`)).status).toBe(404);
});

test("plaintext configuration is restricted to its authenticated creator", async () => {
	const owner = { ...fallbackUser, id: `source-owner-${crypto.randomUUID()}`, isAdmin: false };
	const secretId = `owner-secret-${crypto.randomUUID()}`;
	await putCredential("connection", secretId, "owner-password");
	claim(`ri.fossantir.main.credential.${secretId}`, "credential", owner);
	const sourceId = await userContext.run(owner, async () => (await call("POST", "/source-store/source/v2", {
		name: "owned source", source: { type: "postgres", password: `cred:connection/${secretId}` },
	})).data as string);
	try {
		expect((await call("POST", `/source-store/source/${sourceId}/v2/getSourceConfigWithPlaintextSecretValues`, {})).status).toBe(403);
		const result = await userContext.run(owner, () => call("POST", `/source-store/source/${sourceId}/v2/getSourceConfigWithPlaintextSecretValues`, {}));
		expect(result.status).toBe(200);
		expect(result.data.source.password).toBe("owner-password");
		expect((await call("GET", `/source-store/source/${sourceId}/config`)).data.source.password).toBe(`cred:connection/${secretId}`);
		expect((await kvGet<{ rid: string; createdBy: string }[]>("magritte-coordinator", "sources"))?.find((source) => source.rid === sourceId)?.createdBy).toBe(owner.id);
	} finally {
		await call("DELETE", `/source-store/source/${sourceId}`);
	}
});
