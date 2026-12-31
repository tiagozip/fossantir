import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { state } from "../lib/compass-state";
import { branches, byRid, resources, schemas } from "../lib/store";
import { pg } from "../db";
import { flushStreams } from "../lib/streams";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sc-${suffix}`;
let organization: string;
let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/stream-catalog/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const create = (user: CurrentUser, name: string, route = "streams2", parentRid = project) =>
	call(user, "POST", `/catalog/${route}`, {
		name,
		parentRid,
		branch: "master",
		settings: { partitions: 2, streamTypes: ["HIGH_THROUGHPUT"] },
		isRaw: false,
		markings: [],
	});

const pad = () => Array.from({ length: 600 }, (_, index) => `ri.pad.main.filler.${index}`);

beforeAll(async () => {
	await loadServices();
	const [a, b] = await Promise.all(["sc-alice", "sc-bob"].map((name) => createUser({ username: `${name}-${suffix}` })));
	alice = { id: a.id, username: a.username, displayName: "alice", email: "", isAdmin: false };
	bob = { id: b.id, username: b.username, displayName: "bob", email: "", isAdmin: false };
	organization = createOrganization(`sc-a-${suffix}`).rid;
	setOrganizationMembers(organization, [a.id]);
	setOrganizationMembers(createOrganization(`sc-b-${suffix}`).rid, [b.id]);
	const at = new Date().toISOString();
	resources.push({ rid: project, name: `sc-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: at, updatedAt: at });
});

test("creating a stream from a name and folder makes its dataset", async () => {
	for (const route of ["streams", "streams2", "streams3"]) {
		const name = `events-${route}`;
		const created = await create(alice, name, route);
		expect(created.status).toBe(200);
		const { datasetRid } = created.body.view;
		expect(byRid(datasetRid)).toMatchObject({ name, type: "dataset", parent: project, createdBy: alice.id });
		expect(branches.some((branch) => branch.datasetRid === datasetRid && branch.id === "master")).toBe(true);
		const read = await call(alice, "GET", `/catalog/streams/${datasetRid}/branches/master/views/latest`);
		expect(read.body.view.viewRid).toBe(created.body.view.viewRid);
		expect(read.body.streamSettings).toMatchObject({ partitions: 2, streamTypes: ["HIGH_THROUGHPUT"] });
	}
	expect((await create(alice, "events-streams2")).status).toBe(409);
	expect((await create(alice, " ")).status).toBe(400);
	expect((await create(alice, "nowhere", "streams2", "ri.compass.main.folder.absent")).status).toBe(404);
	expect((await create(bob, "intruder")).status).toBeGreaterThanOrEqual(400);
	expect(resources.some((resource) => resource.name === "intruder")).toBe(false);
});

test("the stream settings dialog replaces stream types and clears latency sampling", async () => {
	const { body } = await create(alice, "tuned");
	const path = `/catalog/streams/views/${body.viewRid}`;
	expect((await call(alice, "PUT", path, { streamSettings: { streamTypes: ["COMPRESSED"], latencyTrackingSamplingRate: 0.5 } })).status).toBe(204);
	expect((await call(alice, "GET", path)).body.streamSettings).toEqual({ partitions: 2, streamTypes: ["COMPRESSED"], latencyTrackingSamplingRate: 0.5 });
	await call(alice, "PUT", path, { streamSettings: { streamTypes: [] } });
	expect((await call(alice, "GET", path)).body.streamSettings).toEqual({ partitions: 2, streamTypes: [] });
});

test("stream writes and lookups check access inside the handler", async () => {
	const { body } = await create(alice, "guarded");
	const { datasetRid, viewRid } = body;
	expect((await call(bob, "POST", "/catalog/streams/fastMerge", { viewRid })).status).toBe(404);
	expect((await call(alice, "POST", "/catalog/streams/fastMerge", { viewRid })).status).toBe(204);
	const branch = await call(bob, "POST", "/catalog/streams2", { pad: pad(), datasetRid, branch: "intruder" });
	expect(branch.status).toBeGreaterThanOrEqual(400);
	expect((await call(alice, "GET", `/catalog/streams/${datasetRid}/branches/intruder/views/latest`)).status).toBe(204);
	const bulk = await call(bob, "POST", "/catalog/streams/bulk/views/latest", { pad: pad(), requests: [{ datasetRid }] });
	expect(JSON.stringify(bulk.body)).not.toContain(viewRid);
});

const schemaOf = (names: string[]) => ({
	fieldSchemaList: names.map((name) => ({ name, type: "STRING", nullable: false })),
	primaryKey: null,
	customMetadata: { streaming: { type: "avro" }, format: "avro" },
});

const streamView = async (user: CurrentUser, name: string, rid: string) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const variables = { rid, datasetRid: rid, branchId: "master", branchName: "master" };
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requests: [{ name, variables }] }) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	const line = ((await response?.text()) ?? "").split("\n").find((item) => item.startsWith("data:")) ?? "";
	return JSON.parse(line.slice(5)).data.catalogDataset.branch.stream.latestView;
};

test("the create stream page keeps the schema, the raw flag and the branch it opens next", async () => {
	const { status, body } = await call(alice, "POST", "/catalog/streams2", {
		name: "raw-events",
		parentRid: project,
		branch: "master",
		settings: { partitions: 3, streamTypes: ["COMPRESSED"] },
		isRaw: true,
		schema: schemaOf(["id", "body"]),
	});
	expect(status).toBe(200);
	const { datasetRid, viewRid } = body.view;
	expect(body.view).toMatchObject({ branch: "master", isRaw: true });
	expect(schemas.find((item) => item.datasetRid === datasetRid)?.fields).toEqual(["id", "body"].map((name) => ({ name, type: "STRING", nullable: false })));
	expect(await streamView(alice, "GetStreamTypes", datasetRid)).toMatchObject({ rid: viewRid, isRaw: true, types: ["COMPRESSED"], latencyTrackingSamplingRate: null });
	expect(await streamView(alice, "ApiBackedStreamResetQuery", datasetRid)).toMatchObject({ isRaw: true, types: ["COMPRESSED"], numberOfPartitions: 3 });

	const reset = await call(alice, "POST", `/catalog/streams/${datasetRid}/branches/master/views`, {
		settings: { partitions: 1, streamTypes: [] },
		isRaw: true,
		schema: schemaOf(["id"]),
	});
	expect(reset.body.view.isRaw).toBe(true);
	expect(schemas.find((item) => item.datasetRid === datasetRid)?.fields.map((field) => field.name)).toEqual(["id"]);
	await flushStreams();
	const [stored] = await pg`SELECT is_raw FROM stream_views WHERE view_rid = ${reset.body.view.viewRid}`;
	expect(stored.is_raw).toBe(true);
});

test("a folder the user cannot write to is refused by the name the create page reads", async () => {
	const viewer = await createUser({ username: `sc-viewer-${suffix}` });
	const user: CurrentUser = { id: viewer.id, username: viewer.username, displayName: "viewer", email: "", isAdmin: false };
	setOrganizationMembers(organization, [alice.id, viewer.id]);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: alice.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	const refused = await create(user, "not-allowed");
	expect(refused.status).toBe(403);
	expect(refused.body).toMatchObject({ errorCode: "PERMISSION_DENIED", errorName: "StreamCatalog:CannotCreateStream2" });
	expect(resources.some((resource) => resource.name === "not-allowed")).toBe(false);
	const { body } = await create(alice, "viewer-guard");
	for (const route of ["streams2", "streams3"]) expect((await call(user, "POST", `/catalog/${route}`, { datasetRid: body.datasetRid, branch: "sneaky" })).status).toBe(403);
	delete state.roleGrants[project];
});
