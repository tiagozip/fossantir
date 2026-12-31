import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { getRef } from "../lib/contour-paths";
import { type CurrentUser, userContext } from "../lib/current-user";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.contour-copy-${suffix}`;
const dataset = `ri.foundry.main.dataset.contour-copy-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

const call = (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});
};

const data = async (method: string, path: string, value?: unknown) => {
	const response = await call(owner, method, path, value);
	expect(response.status).toBe(200);
	return response.json();
};

const createAnalysis = async (name: string) =>
	(await data("POST", `/analyses/create-analysis/v3?name=${name}&parentFolderId=${project}`)).rid as string;

const linkedAnalysis = async () => {
	const rid = await createAnalysis("Linked");
	const upstream = await data("POST", "/refs", { id: dataset, refName: "Upstream" });
	const downstream = await data("POST", `/refs/${upstream.id.rid}/create-from-ref-head`);
	const unrelated = await data("POST", "/refs", { id: dataset, refName: "Unrelated" });
	await data("POST", `/analyses/${rid}/metadata/batch-refs`, [upstream, downstream, unrelated].map(({ id }) => ({ refId: id.rid })));
	return { rid, upstream: upstream.id.rid as string, downstream: downstream.id.rid as string };
};

const startOf = (rid: string) => getRef(rid)?.nodes[0].boardState.startingSetDescription;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const user = async (role: string): Promise<CurrentUser> => {
		const { id, username } = await createUser({ username: `contour-${role}-${suffix}`, isAdmin: false });
		return { id, username, displayName: username, email: "", isAdmin: false };
	};
	owner = await user("owner");
	viewer = await user("viewer");
	outsider = await user("outsider");
	setOrganizationMembers(createOrganization(`contour-a-${suffix}`).rid, [owner.id, viewer.id]);
	setOrganizationMembers(createOrganization(`contour-b-${suffix}`).rid, [outsider.id]);
	const now = new Date().toISOString();
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: "contour copy", type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	branches.push({ id: "master", rid: `ri.foundry.main.branch.contour-copy-${suffix}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	const transactionRid = `ri.foundry.main.transaction.contour-copy-${suffix}`;
	transactions.push({ rid: transactionRid, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id\n1\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }] });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("copying a path brings its upstream paths only when dependent refs are requested", async () => {
	const { rid, upstream, downstream } = await linkedAnalysis();
	const alone = await createAnalysis("Alone");
	const single = await data("POST", `/analyses/${rid}/refs/${downstream}/destination/${alone}/copy?copyDependentRefs=false`);
	expect((await data("GET", `/analyses/${alone}`)).refs).toEqual([single]);
	expect(startOf(single.rid).refRid.rid).toBe(upstream);

	const together = await createAnalysis("Together");
	const copied = await data("POST", `/analyses/${rid}/refs/${downstream}/destination/${together}/copy?copyDependentRefs=true`);
	const { refs } = await data("GET", `/analyses/${together}`);
	expect(refs).toHaveLength(2);
	expect(refs[1]).toEqual(copied);
	expect(refs[0].rid).not.toBe(upstream);
	expect(getRef(refs[0].rid)?.name).toBe("Upstream");
	expect(startOf(copied.rid).refRid.rid).toBe(refs[0].rid);
	expect(startOf(downstream).refRid.rid).toBe(upstream);
});

test("a copied analysis links its paths to each other instead of to the original", async () => {
	const { rid, upstream } = await linkedAnalysis();
	const { newAnalysisId } = await data("POST", `/analyses/${rid}/copy`, { refsToCopy: null });
	const { refs } = await data("GET", `/analyses/${newAnalysisId.rid}`);
	expect(refs).toHaveLength(3);
	expect(refs[0].rid).not.toBe(upstream);
	expect(startOf(refs[1].rid).refRid.rid).toBe(refs[0].rid);
});

test("analysis operations refuse callers without access and leave the analysis unchanged", async () => {
	const { rid, upstream } = await linkedAnalysis();
	const destination = await createAnalysis("Destination");
	const base = `/analyses/${rid}`;
	const parameter = (await data("POST", `${base}/metadata/parameters/add`, { name: "Region" })).parameters[0].id.id;
	const group = (await data("POST", `${base}/metadata/parameterGroups/add`, { name: "Group", parameters: [parameter] })).parameterGroups[0].id;
	const before = await data("GET", base);
	const writes: [string, string, unknown?][] = [
		["POST", `${base}/metadata/batch-refs`, []],
		["PUT", `${base}/metadata/name`, "Renamed"],
		["PUT", `${base}/metadata/parameterGroups`, { parameterGroups: [] }],
		["PUT", `${base}/metadata/parameterGroups/${group}`, { name: "Changed", parameters: [] }],
		["POST", `${base}/metadata/parameterGroups/add`, { name: "Added", parameters: [] }],
		["PUT", `${base}/metadata/parameterGroups/ordering/true`],
		["DELETE", `${base}/metadata/parameters/${parameter}`],
		["PUT", `${base}/metadata/parameters/${parameter}`, { name: "Changed" }],
		["POST", `${base}/metadata/parameters/add`, { name: "Added" }],
		["PUT", `${base}/metadata/parameters/ungrouped-ordering`, { parametersOrdering: [] }],
		["POST", `${base}/metadata/refs`, { refId: upstream }],
		["PUT", `${base}/metadata/reorder`, []],
		["DELETE", `${base}/refs/${upstream}`],
		["POST", `${base}/session/s/try-fix-out-of-sync-refs`],
		["PUT", `${base}/metadata/set-analysis-force-dashboard-for-viewers/true`],
		["PUT", `${base}/metadata/set-analysis-should-autopropagate/true`],
		["PUT", `${base}/metadata/set-analysis-should-update-on-open/true`],
		["PUT", `${base}/metadata/set-default-analysis-view-mode/VIEW`],
		["PUT", `${base}/metadata/set-default-analysis-view/DASHBOARD`],
		["PUT", `${base}/metadata/set-display-timezone/UTC/false`],
		["PUT", `${base}/metadata/should-use-creator-for-permissions/true`],
		["PUT", `${base}/session/s/metadata/try-set-analysis-should-autopropagate`, true],
		["PUT", `${base}/tags`, ["changed"]],
		["POST", `${base}/refs/${upstream}/destination/${destination}/copy`],
	];
	const accepted: string[] = [];
	for (const [user, name] of [[viewer, "viewer"], [outsider, "outsider"]] as const)
		for (const [method, path, value] of writes) {
			const { status } = await call(user, method, path, value);
			if (status !== 403 && status !== 404) accepted.push(`${name} ${method} ${path} ${status}`);
		}
	expect(accepted).toEqual([]);
	expect([403, 404]).toContain((await call(outsider, "POST", `${base}/copy`, { refsToCopy: null })).status);
	expect(await data("GET", base)).toEqual(before);
	expect((await data("GET", `/analyses/${destination}`)).refs).toEqual([]);
});
