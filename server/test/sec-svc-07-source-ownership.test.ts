import { beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { magritteSourceOf } from "../services/magritte-coordinator";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const owner = { ...fallbackUser, id: `source-owner-${crypto.randomUUID()}`, isAdmin: false, roles: [] };
const intruder = { ...owner, id: `source-intruder-${crypto.randomUUID()}` };

const ownedSource = () =>
	userContext.run(owner, async () => {
		const response = await call("POST", "/magritte-coordinator/api/sources", { name: "owned", sourceType: "jdbc", agentRids: ["agent-one"] });
		expect(response.status).toBe(200);
		return (await response.json()).rid as string;
	});

test("cloud migration refuses other users' sources", async () => {
	const rid = await ownedSource();
	await userContext.run(intruder, async () => {
		expect((await call("POST", "/magritte-coordinator/api/cloud-migration-v2/migrate-source", { sourceId: rid, representativeAgentId: "agent-one" })).status).toBe(403);
	});
	expect(magritteSourceOf(rid)?.agentRids).toEqual(["agent-one"]);
	await userContext.run(owner, async () => {
		expect((await call("POST", "/magritte-coordinator/api/cloud-migration-v2/migrate-source", { sourceId: rid, representativeAgentId: "agent-one" })).status).toBe(200);
	});
	await userContext.run(intruder, async () => {
		expect((await call("POST", `/magritte-coordinator/api/cloud-migration-v2/revert-source-migration/${rid}`)).status).toBe(403);
		expect((await call("POST", `/magritte-coordinator/api/cloud-migration-v2/source-migration-info/${rid}`)).status).toBe(403);
	});
	expect(magritteSourceOf(rid)?.agentRids).toEqual([]);
	await userContext.run(owner, async () => {
		expect((await call("POST", `/magritte-coordinator/api/cloud-migration-v2/revert-source-migration/${rid}`)).status).toBe(200);
	});
	expect(magritteSourceOf(rid)?.agentRids).toEqual(["agent-one"]);
});

test("code resource imports and usage restrictions refuse other users' sources", async () => {
	const rid = await ownedSource();
	const base = "/ai-fde/api/code-resource-source-import";
	const repo = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	await userContext.run(intruder, async () => {
		expect((await call("PUT", `${base}/code-resources/${repo}/sources`, { sourceRids: [rid] })).status).toBe(403);
		expect((await call("PUT", `${base}/sources/${rid}/usage-restrictions`, { allowStemmaRepositoriesUsage: true })).status).toBe(403);
	});
	expect(magritteSourceOf(rid)?.config.codeResourceImports).toBeUndefined();
	expect(magritteSourceOf(rid)?.config.codeResourceImportUsageRestrictionsV2).toBeUndefined();
	await userContext.run(owner, async () => {
		expect((await call("PUT", `${base}/code-resources/${repo}/sources`, { sourceRids: [rid] })).status).toBe(204);
	});
	await userContext.run(intruder, async () => {
		expect((await call("PUT", `${base}/code-resources/${repo}/sources`, { sourceRids: [] })).status).toBe(403);
		expect((await call("DELETE", `${base}/sources/${rid}/code-resources`, { codeResourceRids: [repo] })).status).toBe(403);
	});
	expect(magritteSourceOf(rid)?.config.codeResourceImports).toEqual([repo]);
});

test("CDC extracts refuse other users' sources", async () => {
	const rid = await ownedSource();
	const theirs = await userContext.run(intruder, async () => {
		const response = await call("POST", "/magritte-coordinator/api/sources", { name: "other", sourceType: "jdbc" });
		return (await response.json()).rid as string;
	});
	const base = "/magritte-coordinator/api/cdc";
	const config = { tables: ["orders"] };
	const id = await userContext.run(owner, async () => {
		const response = await call("POST", `${base}/extract`, { sourceId: rid, cdcStreamingExtractConfig: config });
		expect(response.status).toBe(200);
		return (await response.json()).streamingExtractId as string;
	});
	await userContext.run(intruder, async () => {
		expect((await call("POST", `${base}/extract`, { sourceId: rid, cdcStreamingExtractConfig: config })).status).toBe(403);
		expect((await call("GET", `${base}/extract/${id}`)).status).toBe(403);
		expect((await call("POST", `${base}/extract/${id}`, { cdcStreamingExtractConfig: { tables: ["stolen"] } })).status).toBe(403);
		expect((await call("DELETE", `${base}/extract/${id}`)).status).toBe(403);
		expect(await (await call("POST", `${base}/extracts/cdc/get-bulk`, [id])).json()).toEqual({});
		expect(await (await call("GET", `${base}/extracts/source/${rid}`)).json()).toEqual([]);
	});
	await userContext.run(owner, async () => {
		expect((await call("POST", `${base}/extract/${id}`, { sourceId: theirs })).status).toBe(403);
		expect((await (await call("GET", `${base}/extract/${id}`)).json())).toMatchObject({ sourceId: rid, cdcStreamingExtractConfig: config });
		expect((await call("DELETE", `${base}/extract/${id}`)).status).toBe(200);
	});
});
