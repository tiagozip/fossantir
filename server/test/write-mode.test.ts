import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices, type Ctx, type Service } from "../router";
import { resources } from "../lib/store";
import workflowBuilder, { handleObjectEdit } from "../services/workflow-builder";

const workflowPath = (path: string, rid: string, sandboxId = "main", versionId = "") =>
	`/flow/api${path.replace("{workflowRid}", rid).replace("{sandboxId}", sandboxId).replace("{versionId}", versionId)}`;
const persistedWorkflows = () => kvGet<Record<string, {
	reservedWhenNodes?: string[];
	commits: Record<string, { snapshot: unknown }>;
	releases: Record<string, { commitHash: string }>;
	executions?: unknown[];
}>>("workflow-builder", "state");
beforeAll(async () => {
	await loadServices();
});

const call = async (path: string, method = "GET", input: unknown = {}, service?: Service) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		...(method === "GET" ? {} : {
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		}),
	});
	const response = service
		? await service.handle({ path: url.pathname, url, method, req, body: async () => input } satisfies Ctx)
		: await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	if (!response) throw new Error(`no response for ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};
const create = async (name: string) => {
	const created = await call("/flow/api/workflow-builder/create", "POST", { name, ontologyRids: ["ri.ontology.main.ontology.fossantir"] });
	expect(created.status).toBe(200);
	return created.body.workflowDetails.rid as string;
};
const snapshot = (when: string) => ({
	definition: { triggerAndLogic: [{
		trigger: { instantiatedTransform: { id: when, transformId: "whenObjectAddedToObjectSetExecutePerObject",
			arguments: { objectSet: { objectType: "legacyTicket" } } } },
		logic: { instantiatedTransforms: [], innerGroupedTransforms: [] },
	}], sharedGroupedTransforms: [], arguments: {} },
	display: { nodes: [{ id: when }], watchlists: [] },
});

test("write mode creates resources, reads workflows, reserves when nodes and saves isolated sandboxes", async () => {
	const rid = await create("legacy tickets");
	expect(resources.find((resource) => resource.rid === rid)?.name).toBe("legacy tickets");
	const loaded = await call(workflowPath("/workflow-builder/{workflowRid}", rid));
	expect(loaded.status).toBe(200);
	expect(loaded.body.workflowDetails).toMatchObject({ rid, name: "legacy tickets", sandboxes: ["main"] });
	const initial = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid));
	expect(initial.status).toBe(200);
	const when = await call(workflowPath("/workflow-builder/{workflowRid}/when", rid), "POST");
	const otherWhen = await call(workflowPath("/workflow-builder/{workflowRid}/when", rid), "POST");
	expect(when.status).toBe(200);
	expect(otherWhen.body.whenNodeId).not.toBe(when.body.whenNodeId);
	const saved = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "feature"), "POST", {
		expectedHead: initial.body.versionDetails.id, snapshot: snapshot(when.body.whenNodeId), message: "ticket trigger",
	});
	expect(saved.status).toBe(200);
	const feature = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "feature"));
	expect(feature.status).toBe(200);
	expect(feature.body.versionDetails.snapshot).toEqual(snapshot(when.body.whenNodeId));
	expect((await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid))).body.versionDetails.id).toBe(initial.body.versionDetails.id);
	expect((await call(workflowPath("/workflow-builder/{workflowRid}", rid))).body.workflowDetails.sandboxes).toEqual(["main", "feature"]);
	const persisted = await persistedWorkflows();
	expect(persisted?.[rid].reservedWhenNodes).toEqual([when.body.whenNodeId, otherWhen.body.whenNodeId]);
	expect(persisted?.[rid].commits[saved.body.versionDetails.id].snapshot).toEqual(snapshot(when.body.whenNodeId));
	expect((await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "feature"), "POST", { expectedHead: "stale", snapshot: snapshot("x") })).status).toBe(409);
	expect((await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "feature"), "POST", { snapshot: {} })).status).toBe(400);
	expect((await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "feature"), "POST", { snapshot: { definition: {}, display: {} }, graph: { nodes: [] } })).status).toBe(400);
	expect((await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "feature"))).body.versionDetails.id).toBe(saved.body.versionDetails.id);
	expect((await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "missing"))).status).toBe(404);
	expect((await call(workflowPath("/workflow-builder/{workflowRid}", "missing"))).status).toBe(404);
	const modern = await call(`/workflow-builder/api/workflow/${rid}`, "GET", {}, workflowBuilder);
	expect(modern.body.workflowMetadata.rid).toBe(rid);
});

test("write mode publishes saved versions, pages ancestry and filters real object runs by version and node", async () => {
	const rid = await create("legacy execution");
	const when = (await call(workflowPath("/workflow-builder/{workflowRid}/when", rid), "POST")).body.whenNodeId;
	const first = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid), "POST", { snapshot: snapshot(when), message: "first" });
	const v1 = first.body.versionDetails.id;
	const publish = await call("/flow/api/workflow-builder/publish", "POST", { workflowRid: rid, sandboxId: "main", versionId: v1, version: "1.0.0" });
	expect(publish.status).toBe(200);
	expect(publish.body.release).toMatchObject({ version: "1.0.0", commitHash: v1 });
	const emit = async (object: string) => handleObjectEdit({
		kind: "create", typeId: "legacyTicket", typeRid: "ri.ontology.main.object-type.legacy-ticket",
		primaryKey: object, primaryKeyField: "id", objectRid: `ri.phonograph2-objects.main.object.${object}`,
		before: null, after: { id: object },
	});
	await emit("one");
	const second = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid), "POST", { expectedHead: v1, snapshot: snapshot(when), message: "second" });
	const v2 = second.body.versionDetails.id;
	const next = await call("/flow/api/workflow-builder/publish", "POST", { workflowRid: rid, sandboxId: "main", versionId: v2, version: "2.0.0" });
	expect(next.status).toBe(200);
	await emit("one");
	await emit("two");
	const runs = await call("/flow/api/workflow-builder/latestObjectRunForWhenNode", "POST", { workflowRid: rid, whenNodeId: when });
	expect(runs.status).toBe(200);
	expect(runs.body.objects).toHaveLength(2);
	expect(runs.body.objects.every((run: { status: string; versionId: string }) => run.status === "SUCCESS" && run.versionId === v2)).toBe(true);
	const historical = await call("/flow/api/workflow-builder/latestObjectRunForWhenNodeByVersion", "POST", { workflowRid: rid, whenNodeId: when, versionId: v1 });
	expect(historical.status).toBe(200);
	expect(historical.body.objects).toEqual([expect.objectContaining({ objectRid: "ri.phonograph2-objects.main.object.one", versionId: v1 })]);
	expect((await call("/flow/api/workflow-builder/latestObjectRunForWhenNode", "POST", { workflowRid: rid, whenNodeId: "wrong" })).body.objects).toEqual([]);
	expect((await call("/flow/api/workflow-builder/latestObjectRunForWhenNodeByVersion", "POST", { workflowRid: rid, whenNodeId: when, versionId: v2, objectRids: ["ri.phonograph2-objects.main.object.two"] })).body.objects).toHaveLength(1);
	const releasedRuns = await call("/flow/api/workflow-builder/latestObjectRunForWhenNodeByVersion", "POST", { workflowRid: rid, whenNodeId: when, versionId: "1.0.0" });
	expect(releasedRuns.status).toBe(200);
	expect(releasedRuns.body).toEqual(historical.body);
	const otherRid = await create("isolated execution");
	expect((await call("/flow/api/workflow-builder/latestObjectRunForWhenNode", "POST", { workflowRid: otherRid, whenNodeId: when })).body.objects).toEqual([]);
	expect((await call("/flow/api/workflow-builder/latestObjectRunForWhenNode", "POST", { workflowRid: rid, whenNodeId: when, startTime: "2099-01-01T00:00:00Z" })).body.objects).toEqual([]);
	const history = await call(workflowPath("/workflow-builder/{workflowRid}/versions/{versionId}/history?pageSize=1", rid, "main", v2));
	expect(history.status).toBe(200);
	expect(history.body.versions).toEqual([expect.objectContaining({ id: v2, message: "second", parentHashes: [v1] })]);
	const page = await call(`${workflowPath("/workflow-builder/{workflowRid}/versions/{versionId}/history", rid, "main", "2.0.0")}?pageSize=1&pageToken=${history.body.nextPageToken}`);
	expect(page.body.versions[0]).toMatchObject({ id: v1, message: "first" });
	const complete = await call(workflowPath("/workflow-builder/{workflowRid}/versions/{versionId}/history", rid, "main", v2));
	expect(complete.body.versions.slice(0, 2).map((version: { id: string }) => version.id)).toEqual([v2, v1]);
	expect(complete.body.versions[2].id).toBe(complete.body.versions[1].parentHashes[0]);
	expect((await call("/flow/api/workflow-builder/publish", "POST", { workflowRid: rid, versionId: v1 })).status).toBe(409);
	expect((await call("/flow/api/workflow-builder/publish", "POST", { workflowRid: rid, version: "2.0.0" })).status).toBe(409);
	expect((await call("/flow/api/workflow-builder/latestObjectRunForWhenNodeByVersion", "POST", { workflowRid: rid, whenNodeId: when, versionId: "missing" })).status).toBe(404);
	const persisted = await persistedWorkflows();
	expect(persisted?.[rid].releases["1.0.0"].commitHash).toBe(v1);
	expect(persisted?.[rid].executions).toHaveLength(3);
});

test("write mode accepts the legacy graph on the workflow-builder API alias", async () => {
	const root = "/workflow-builder/api/workflow-builder";
	const created = await call(`${root}/create`, "POST", { name: "graph" }, workflowBuilder);
	const rid = created.body.workflowDetails.rid;
	const graph = { nodes: [{ id: "n1", logic: { logicSnapshot: "{}" } }], edges: [] };
	const saved = await call(`${root}/${rid}/main`, "POST", { graph }, workflowBuilder);
	expect(saved.status).toBe(200);
	expect(saved.body.versionDetails.graph).toEqual(graph);
	const released = await call("/flow/api/workflow-builder/publish", "POST", {
		workflowRid: rid, versionId: saved.body.versionDetails.id, version: "1.0.0",
	});
	expect(released.status).toBe(200);
	const loaded = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid));
	expect(loaded.body.versionDetails.graph).toEqual(graph);
	const branch = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "experiment"), "POST", {
		expectedHead: saved.body.versionDetails.id,
		graph: { nodes: [{ id: "experiment" }], edges: [] },
	});
	expect(branch.status).toBe(200);
	const main = await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid), "POST", {
		expectedHead: saved.body.versionDetails.id,
		graph: { nodes: [{ id: "main" }], edges: [] },
	});
	expect(main.status).toBe(200);
	const history = await call(workflowPath("/workflow-builder/{workflowRid}/versions/{versionId}/history", rid, "experiment", branch.body.versionDetails.id));
	expect(history.status).toBe(200);
	expect(history.body.versions.slice(0, 2).map((version: { id: string }) => version.id)).toEqual([
		branch.body.versionDetails.id,
		saved.body.versionDetails.id,
	]);
	expect(history.body.versions).toHaveLength(3);
	expect(history.body.versions.some((version: { id: string }) => version.id === main.body.versionDetails.id)).toBe(false);
	expect((await call(workflowPath("/workflow-builder/{workflowRid}/{sandboxId}", rid, "experiment"))).body.versionDetails.graph.nodes).toEqual([{ id: "experiment" }]);
	const persisted = await persistedWorkflows();
	expect(persisted?.[rid].releases["1.0.0"].commitHash).toBe(saved.body.versionDetails.id);
	expect(persisted?.[rid].commits[saved.body.versionDetails.id].snapshot).toMatchObject({ graph });
	expect(persisted?.[rid].commits[main.body.versionDetails.id].snapshot).toMatchObject({ graph: { nodes: [{ id: "main" }] } });
});
