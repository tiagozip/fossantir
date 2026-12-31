import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const registry = "/function-registry/api";
const coordinator = "/magritte-coordinator/api";
const ontologyRid = "ri.ontology.main.ontology.fossantir";
const spec = { version: "1.0.0", locator: { type: "artifact", artifact: { rid: "test" } }, inputs: [], output: { type: "double", double: {} } };
let owner: CurrentUser;
let outsider: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({
	...fallbackUser,
	id: user.id,
	username: user.username,
	displayName: user.username,
	isAdmin: false,
	roles: [],
	directRoles: [],
	inheritedRoles: [],
});

const call = (user: CurrentUser, method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(path, "http://localhost");
		const request = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
		const response = await dispatch(request, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

const read = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

beforeAll(async () => {
	await loadServices();
	owner = as(await createUser({ username: `ops11-owner-${suffix}` }));
	outsider = as(await createUser({ username: `ops11-outsider-${suffix}` }));
});

test("only the creator or an administrator changes a function outside a folder", async () => {
	const { functionRid } = await read(owner, "POST", `${registry}/functions`, { displayName: "Owned" });
	const apiName = `owned${suffix}`;
	await read(owner, "POST", `${registry}/functions/${functionRid}/specs`, spec);
	const refused: [string, string, unknown][] = [
		["POST", `/functions/${functionRid}/specs`, { ...spec, version: "2.0.0" }],
		["POST", `/functions/${functionRid}/metadata/display-name`, "Hijacked"],
		["PUT", "/functions/batch/metadata/api-names", { requests: [{ functionRid, apiName: `stolen${suffix}` }] }],
		["POST", "/functions/batch/appendOntologyBinding", { requests: [{ functionRid, ontologyRid }] }],
		["POST", "/functions/batch/specs/register", { requests: [{ functionRid, spec: { ...spec, version: "3.0.0" } }] }],
		["PUT", "/functions/v1/async/register/specs", { specs: [{ ...spec, rid: functionRid, version: "4.0.0" }] }],
		["POST", "/functions/source", { functionRid, displayName: "Hijacked", version: "5.0.0", source: "export default () => 1;" }],
		["POST", "/functions/reindex", undefined],
	];
	for (const [method, path, data] of refused) expect((await call(outsider, method, `${registry}${path}`, data)).status).toBe(403);
	expect((await read(owner, "PUT", `${registry}/functions/${functionRid}/resolve`, { range: "*" })).specs.map((item: { version: string }) => item.version)).toEqual(["1.0.0"]);
	await read(owner, "PUT", `${registry}/functions/batch/metadata/api-names`, { requests: [{ functionRid, apiName }] });
	expect((await read(owner, "GET", `${registry}/functions/global/specs/${apiName}`)).spec.rid).toBe(functionRid);
	await read(fallbackUser, "PUT", `${registry}/functions/batch/metadata/api-names`, { requests: [{ functionRid, apiName: `admin${suffix}` }] });
});

test("functions in a private folder follow the folder's access", async () => {
	const folder = await read(owner, "POST", "/compass/api/folders", { name: `ops11 ${suffix}`, parentId: "ri.compass.main.folder.0" });
	state.roleGrants[folder.rid] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
	const { functionRid } = await read(owner, "POST", `${registry}/functions`, { displayName: "In folder", parentCompassRid: folder.rid });
	const apiName = `folder${suffix}`;
	await read(owner, "POST", `${registry}/functions/${functionRid}/specs`, spec);
	await read(owner, "PUT", `${registry}/functions/batch/metadata/api-names`, { requests: [{ functionRid, apiName }] });
	await read(fallbackUser, "POST", `${registry}/functions/batch/appendOntologyBinding`, { requests: [{ functionRid, ontologyRid }] });
	const usage = { functionVersionUsage: { "1.0.0": [{ usedAt: "2026-11-01T00:00:00Z" }] } };
	expect((await call(outsider, "POST", `${registry}/functions/${functionRid}/specs`, { ...spec, version: "2.0.0" })).status).toBe(403);
	expect((await call(outsider, "PUT", `${registry}/functions/${functionRid}/usageHistory`, usage)).status).toBe(403);
	expect((await call(outsider, "PUT", `${registry}/functions/batch/usageHistory`, { requests: [{ functionRid, usageHistory: usage }] })).status).toBe(403);
	expect((await call(outsider, "GET", `${registry}/functions/ontology/${ontologyRid}/specs/${apiName}`)).status).toBe(404);
	expect((await read(outsider, "POST", `${registry}/functions/ontology/${ontologyRid}/specs/batch`, { apiNames: [apiName] })).responses).toEqual({});
	expect((await read(owner, "GET", `${registry}/functions/ontology/${ontologyRid}/specs/${apiName}`)).spec.rid).toBe(functionRid);
	await read(owner, "PUT", `${registry}/functions/${functionRid}/usageHistory`, usage);
	expect((await read(owner, "GET", `${registry}/functions/${functionRid}/usageHistory`)).usageHistory.functionVersionUsage["1.0.0"]).toHaveLength(1);
});

test("a batch of api names is refused whole when one entry is unusable", async () => {
	const create = async () => (await read(owner, "POST", `${registry}/functions`, { displayName: "Batch" })).functionRid;
	const [first, second] = [await create(), await create()];
	const rename = (requests: unknown[]) => call(owner, "PUT", `${registry}/functions/batch/metadata/api-names`, { requests });
	const apiName = `batch${suffix}`;
	await read(owner, "POST", `${registry}/functions/${first}/specs`, spec);
	expect((await rename([{ functionRid: first, apiName }, { functionRid: second, apiName: "not valid!" }])).status).toBe(400);
	expect((await rename([{ functionRid: first, apiName }, { functionRid: second, apiName }])).status).toBe(400);
	expect((await rename([{ functionRid: first, apiName }, { functionRid: "ri.function-registry.main.function.missing", apiName: `other${suffix}` }])).status).toBe(404);
	expect((await call(owner, "GET", `${registry}/functions/global/specs/${apiName}`)).status).toBe(404);
	expect((await rename([{ functionRid: first, apiName }])).status).toBe(200);
	expect((await read(owner, "GET", `${registry}/functions/global/specs/${apiName}`)).spec.rid).toBe(first);
});

test("tasks are readable and writable only by the owner of their source", async () => {
	const { sources } = await import("../services/magritte-coordinator");
	const source = (user: CurrentUser) => {
		const rid = `ri.magritte.main.source.${crypto.randomUUID()}`;
		sources.push({ rid, name: rid, description: "", parentRid: null, sourceType: "directory", config: {}, runtimePlatform: {}, agentRids: [], createdBy: user.id, createdAt: "", updatedAt: "" } as unknown as (typeof sources)[number]);
		return rid;
	};
	const mine = source(owner);
	const theirs = source(outsider);
	const task = { jobSpecRid: `ops11-${suffix}`, sourceId: mine };
	const listing = `${coordinator}/task-store/tasks/source/${mine}`;
	await read(owner, "POST", `${coordinator}/task-store/task`, task);
	await read(owner, "POST", `${coordinator}/task-store/source-metadata/${mine}`, { name: "owner" });
	expect((await call(outsider, "GET", listing)).status).toBe(403);
	expect((await call(outsider, "POST", `${coordinator}/task-store/source-metadata/${mine}`, { name: "outsider" })).status).toBe(403);
	expect((await call(outsider, "POST", `${coordinator}/task-store/task`, { ...task, sourceId: theirs })).status).toBe(403);
	expect((await call(outsider, "POST", `${coordinator}/task-store/tasks`, { tasks: [{ jobSpecRid: `ops11-new-${suffix}`, sourceId: theirs }, task] })).status).toBe(403);
	expect((await call(outsider, "DELETE", `${coordinator}/task-store/task/${task.jobSpecRid}`)).status).toBe(403);
	expect((await read(outsider, "GET", `${coordinator}/task-store/tasks/source/${theirs}`)).tasks).toEqual([]);
	expect(await read(owner, "GET", listing)).toEqual({ tasks: [task], sourceMetadata: { name: "owner" } });
	await read(owner, "DELETE", `${coordinator}/task-store/task/${task.jobSpecRid}`);
	expect((await read(owner, "GET", listing)).tasks).toEqual([]);
});
