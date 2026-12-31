import { beforeAll, describe, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { modifyOntology } from "../lib/ontology-changes";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { openIssue } from "../services/issues";

type Json = Record<string, any>;

const suffix = crypto.randomUUID().slice(0, 8);
const admin: CurrentUser = { ...fallbackUser, isAdmin: true };
const project = `ri.compass.main.folder.ccs-${suffix}`;
const short = `ccs${suffix}`;
const long = `big-ccs${suffix}`;
const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;
let owner: CurrentUser;
let viewer: CurrentUser;
let stranger: CurrentUser;

const asUser = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const send = (user: CurrentUser, method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
		return (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 });
	});

const read = async (...args: Parameters<typeof send>): Promise<Json> => {
	const response = await send(...args);
	const text = await response.text();
	expect({ status: response.status, text: response.ok ? "" : text }).toEqual({ status: 200, text: "" });
	return JSON.parse(text);
};

const enforced = async <T>(run: () => Promise<T>) => {
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		return await run();
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
};

beforeAll(async () => {
	await loadServices();
	owner = await asUser("ccs-owner");
	viewer = await asUser("ccs-viewer");
	stranger = await asUser("ccs-stranger");
	const now = new Date().toISOString();
	const resource = (rid: string, type: Resource["type"], parent: string) =>
		resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy: owner.id, createdAt: now, updatedAt: now });
	resource(project, "compass-project", "ri.compass.main.folder.0");
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	for (const id of [short, long]) {
		const datasetRid = `ri.foundry.main.dataset.${id}`;
		const transactionRid = `ri.foundry-catalog.main.transaction.${id}`;
		resource(datasetRid, "dataset", project);
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${id}`, datasetRid, parentBranchId: null, createdAt: now });
		transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
		const content = "id,label\n1,first\n2,second\n";
		files.push({ path: "part-0.csv", datasetRid, transactionRid, sizeBytes: content.length, content });
		schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }, { name: "label", type: "STRING", nullable: true }] });
	}
});

describe("issue tags", () => {
	test("create and update answer with a tag envelope and keep the organization scope and supporter", async () => {
		const organizationRid = `ri.multipass..organization.${suffix}`;
		const supporter = { type: "user", user: "helper" };
		const { tag } = await read(admin, "POST", "/issues/api/tags", { name: "triage", color: "#111111", category: "status", supporter, scopeId: { organizationRid, type: "organizationRid" } });
		expect(tag).toMatchObject({ name: "triage", supporter, scopeId: { organizationRid, type: "organizationRid" } });
		const updated = await read(admin, "PUT", `/issues/api/tags/${tag.rid}`, { rid: "ri.issues.main.tag.forged", name: "triaged", color: "#222222", category: "status" });
		expect(updated.tag).toMatchObject({ rid: tag.rid, name: "triaged", color: "#222222", scopeId: { organizationRid, type: "organizationRid" } });
		expect(updated.tag.supporter).toBeNull();
		const listed = await read(admin, "GET", "/issues/api/tags?pageSize=1000");
		expect(listed.values.find((entry: Json) => entry.rid === tag.rid)).toEqual(updated.tag);
		expect((await send(stranger, "PUT", `/issues/api/tags/${tag.rid}`, { name: "taken" })).status).toBe(403);
	});

	test("tag records describe the association the issue timeline renders", async () => {
		const issue = userContext.run(admin, () => openIssue({ title: `tagged ${suffix}` }));
		const { tag } = await read(admin, "POST", "/issues/api/tags", { name: "timeline", color: "#111111", category: "status", scopeId: null });
		await read(admin, "POST", "/issues/api/batch/resource/tags", { issueRids: [issue.rid], addTagRids: [tag.rid], removeTagRids: [] });
		const { records } = await read(admin, "GET", `/issues/api/issues/${issue.rid}/tags/records`);
		expect(records).toHaveLength(1);
		expect(records[0].data).toEqual({ type: "associated", associated: { addedTags: [tag.rid], removedTags: [] } });
		expect(records[0].attribution.userId).toBe(admin.id);
	});
});

describe("comments", () => {
	test("pages follow the requested sort order", async () => {
		const resourceId = `ri.test.main.sorted.${suffix}`;
		for (const text of ["one", "two", "three"]) await read(admin, "POST", `/comments/api/${resourceId}/comments`, { content: { text } });
		const { responses } = await read(admin, "POST", "/comments/api/comments/batch/page-v2", {
			requests: ["OLDEST_TO_NEWEST", "NEWEST_TO_OLDEST"].map((sortOrder) => ({ resourceId, pageSize: 1, sortOrder })),
		});
		expect(responses.map((entry: Json) => entry.response.comments[0].content.text)).toEqual(["one", "three"]);
		const next = await read(admin, "POST", "/comments/api/comments/page-v2", { resourceId, pageSize: 2, sortOrder: "NEWEST_TO_OLDEST", nextPageToken: 1 });
		expect(next.comments.map((entry: Json) => entry.content.text)).toEqual(["two", "one"]);
	});
});

describe("named credentials", () => {
	test("create returns the id the client later deletes and list returns values keyed by id", async () => {
		const base = "/magritte-coordinator/api/named-credentials";
		const parentRid = `ri.stemma.main.repository.${suffix}`;
		const id = await read(owner, "POST", base, { name: "api", description: "key", parentRid, credential: { secrets: { token: "a" } } });
		expect(typeof id).toBe("string");
		const { values } = await read(owner, "GET", `${base}/${parentRid}/list`);
		expect(values).toHaveLength(1);
		expect(values[0]).toMatchObject({ id, name: "api", description: "key", secretNames: ["token"] });
		expect((await read(stranger, "GET", `${base}/${parentRid}/list`)).values).toEqual([]);
		expect((await send(stranger, "DELETE", `${base}/${id}`)).status).toBe(404);
		await read(owner, "DELETE", `${base}/${id}`);
		expect((await read(owner, "GET", `${base}/${parentRid}/list`)).values).toEqual([]);
	});
});

describe("ontology lookups", () => {
	const base = "/ontology-metadata/api/ontology/ontology";

	test("entities resolve to their ontology under the key the client iterates", async () => {
		const { ontologyRids } = await read(admin, "POST", `${base}/getOntologyRidsForEntities`, { entityRids: [typeRid(short), "missing"] });
		expect(ontologyRids).toEqual({ [typeRid(short)]: "ri.ontology.main.ontology.fossantir" });
	});

	test("an object type lists its own and custom actions, not those of a type whose id ends the same way", async () => {
		const created = await userContext.run(admin, () => modifyOntology({
			actionTypesToCreate: {
				custom: {
					apiName: `relabel-${suffix}`,
					parameters: { target: { type: { type: "objectReference", objectReference: { objectTypeId: short } } }, label: { type: { type: "string", string: {} } } },
					logic: { rules: [{ type: "modifyObjectRule", modifyObjectRule: { objectTypeId: short, objectToModify: "target", propertyValues: { label: { parameterId: "label" } } } }] },
				},
			},
		}));
		const custom = (Object.values((created as Json).createdActionTypes)[0] as Json).metadata.rid;
		const expected = [`create-${short}`, `modify-${short}`, `delete-${short}`].map((name) => `ri.actions.main.action-type.${name}`).concat(custom).sort();
		const single = await read(admin, "PUT", `${base}/actionTypesForObjectType`, { objectType: typeRid(short), pageSize: 100 });
		expect(single.actionTypes.map((entry: Json) => entry.metadata.rid).sort()).toEqual(expected);
		for (const path of ["actionTypesForObjectTypes", "connectedActionTypesForObjectTypes"]) {
			const result = await read(admin, "PUT", `${base}/${path}`, { objectTypeRids: [typeRid(short)] });
			expect(result.actionTypeRidsByObjectTypeRid[typeRid(short)].sort()).toEqual(expected);
		}
	});

	test("a viewer can load metadata through the read-only put routes and a stranger cannot", async () => {
		await enforced(async () => {
			for (const [path, payload] of [
				["actionTypesForObjectType", { objectType: typeRid(short), pageSize: 100 }],
				["actionTypesForObjectTypes", { objectTypeRids: [typeRid(short)] }],
				["connectedActionTypesForObjectTypes", { objectTypeRids: [typeRid(short)] }],
			] as const) {
				expect({ path, status: (await send(viewer, "PUT", `${base}/${path}`, payload)).status }).toEqual({ path, status: 200 });
				expect((await send(stranger, "PUT", `${base}/${path}`, payload)).status).toBe(403);
			}
			const datasetRid = `ri.foundry.main.dataset.${short}`;
			const { comment } = await read(owner, "POST", `/comments/api/${datasetRid}/comments`, { content: { text: "note" } });
			expect((await read(viewer, "PUT", `/comments/api/${datasetRid}/comments/by-id`, { commentIds: [comment.id] })).comments[comment.id].content.text).toBe("note");
			expect((await send(stranger, "PUT", `/comments/api/${datasetRid}/comments/by-id`, { commentIds: [comment.id] })).status).toBe(403);
			expect((await send(viewer, "PUT", `/comments/api/${datasetRid}/comments/${comment.id}`, { content: { text: "changed" } })).status).toBe(403);
			expect((await send(viewer, "PUT", `/foundry-catalog/api/catalog/datasets/ri.foundry.main.dataset.${short}/branches/b`, {})).status).toBe(403);
		});
	});
});
