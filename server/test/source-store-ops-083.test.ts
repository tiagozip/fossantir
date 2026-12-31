import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { putCredential } from "../lib/credentials";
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

test("legacy source operations persist changes in the shared source registry", async () => {
	const namespaceRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const secretId = `test-secret-${crypto.randomUUID()}`;
	await putCredential("connections", secretId, "actual-password");
	const sourceId = (await call("POST", "/source-store/source/v2", {
		name: "operations source",
		parentRid: namespaceRid,
		description: "original",
		source: { type: "postgres", password: `cred:connections/${secretId}` },
	})).data as string;
	const otherId = (await call("POST", "/source-store/source/v2", {
		name: "other source", parentRid: namespaceRid, source: { type: "csv" },
	})).data as string;
	try {
		expect((await call("PUT", `/source-store/namespaces/${namespaceRid}/checkSourceApiName`, "new_name")).data).toBe(true);
		expect((await call("PUT", `/source-store/source/${sourceId}/api-name`, "new_name")).status).toBe(200);
		expect((await call("PUT", `/source-store/namespaces/${namespaceRid}/checkSourceApiName`, "new_name")).data).toBe(false);
		expect((await call("GET", `/source-store/source/${sourceId}/description`)).data.description).toBe("original");
		await call("PUT", `/source-store/source/${sourceId}/description`, "rewritten");
		expect((await call("GET", `/source-store/source/${sourceId}/description`)).data.description).toBe("rewritten");
		await call("PUT", `/source-store/source/${sourceId}/display-options`, { icon: "database", color: "cyan" });
		expect((await call("POST", "/source-store/sources/metadata", [sourceId])).data[sourceId].displayOptions.icon).toBe("database");
		expect((await call("POST", `/source-store/source/${sourceId}/v2/getSourceConfigWithPlaintextSecretValues`, {})).data.source.password).toBe("actual-password");
		await call("PUT", `/source-store/source/${sourceId}/runtimePlatform`, { type: "cloud", cloud: { region: "east", agentRids: ["worker-one"] } });
		expect((await call("GET", `/source-store/source/${sourceId}/runtimePlatform/v2`)).data.cloud.region).toBe("east");
		expect((await call("GET", `/source-store/source/${sourceId}/agent`)).data).toBe("worker-one");
		expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["worker-one"]);
		expect((await call("GET", `/source-store/source/${sourceId}/agents/pcloud`)).data).toEqual(["worker-one"]);
		await call("POST", "/source-store/source/agent/extend", { [sourceId]: ["worker-two"] });
		expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["worker-one", "worker-two"]);
		await call("DELETE", `/source-store/source/${sourceId}/agent/worker-one`);
		expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["worker-two"]);
		await call("POST", `/source-store/source/${sourceId}/runtimePlatform/update`, { type: "changeCloudToAgentRuntimePlatform", changeCloudToAgentRuntimePlatform: { cluster: "private" } });
		expect((await call("GET", `/source-store/source/${sourceId}/runtimePlatform/v2`)).data.agent.cluster).toBe("private");
		await call("PUT", `/source-store/source/${sourceId}`, { name: "renamed source", source: { type: "postgres", host: "new.internal" } });
		expect((await call("GET", `/source-store/source/${sourceId}/config`)).data.source.host).toBe("new.internal");
		expect((await kvGet<{ rid: string; name: string; agentRids: string[] }[]>("magritte-coordinator", "sources"))?.find((entry) => entry.rid === sourceId)).toMatchObject({ name: "renamed source", agentRids: ["worker-two"] });
		expect((await call("GET", `/source-store/source/${otherId}/agents`)).data).toEqual([]);
		expect((await call("GET", `/source-store/source/${otherId}/config`)).data.source).toEqual({ type: "csv" });
		expect((await call("PUT", `/source-store/source/${otherId}/api-name`, "new_name")).status).toBe(409);
		expect((await call("PUT", `/source-store/source/${sourceId}/api-name`, "renamed_api")).status).toBe(200);
		expect((await call("PUT", `/source-store/namespaces/${namespaceRid}/checkSourceApiName`, "new_name")).data).toBe(true);
		expect((await call("PUT", `/source-store/namespaces/${namespaceRid}/checkSourceApiName`, "renamed_api")).data).toBe(false);
		expect((await call("GET", `/source-store/source/${sourceId}/agents/pcloud`)).data).toEqual([]);
		expect((await call("POST", "/source-store/source/agent/extend", { [sourceId]: ["worker-three"], [otherId]: ["worker-four"] })).status).toBe(200);
		expect((await call("GET", `/source-store/source/${sourceId}/agents`)).data).toEqual(["worker-two", "worker-three"]);
		expect((await call("GET", `/source-store/source/${otherId}/agents`)).data).toEqual(["worker-four"]);
	} finally {
		expect((await call("DELETE", `/source-store/source/${sourceId}`)).status).toBe(200);
		expect((await call("DELETE", `/source-store/source/${otherId}`)).status).toBe(200);
	}
	expect((await call("GET", `/source-store/source/${sourceId}/description`)).status).toBe(404);
	expect((await kvGet<{ rid: string }[]>("magritte-coordinator", "sources"))?.some((entry) => entry.rid === sourceId)).toBe(false);
});
