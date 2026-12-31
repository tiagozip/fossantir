import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { branches, files, resources, type Resource, schemas, transactions } from "../lib/store";
import { loadServices } from "../router";
import { pathOf } from "../services/compass";
import { call, newUser } from "./sec-svc-21-helpers";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.a15-${suffix}`;
const dataset = `ri.foundry.main.dataset.a15-${suffix}`;
const large = `ri.foundry.main.dataset.a15-large-${suffix}`;
const table = `ri.tables.main.table.a15-${suffix}`;
type User = Awaited<ReturnType<typeof newUser>>;
let owner: User;
let viewer: User;
let stranger: User;

const add = (rid: string, type: Resource["type"], parent: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy: owner.id, createdAt: now, updatedAt: now });
};
const fill = (rid: string, rows: number) => {
	const now = new Date().toISOString();
	const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`, datasetRid: rid, parentBranchId: null, createdAt: now });
	transactions.push({ rid: transactionRid, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = `id\n${Array.from({ length: rows }, (_, index) => index).join("\n")}\n`;
	files.push({ path: "part-0.csv", datasetRid: rid, transactionRid, sizeBytes: content.length, content });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }] });
};
const data = async (user: User, method: string, path: string, input?: unknown) => {
	const response = await call(user, method, path, input);
	expect(response.status).toBe(200);
	return response.json();
};
const refused = (response: Response) => expect([403, 404]).toContain(response.status);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await newUser("a15-owner");
	viewer = await newUser("a15-viewer");
	stranger = await newUser("a15-stranger");
	add(project, "compass-project", "ri.compass.main.folder.0");
	add(dataset, "dataset", project);
	add(large, "dataset", project);
	fill(dataset, 3);
	fill(large, 10_500);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

describe("reads sent as PUT", () => {
	test("viewers can read table details and strangers cannot", async () => {
		const base = "/tables/api/tables";
		expect((await data(viewer, "PUT", `${base}/${table}/statistics/summary`, {})).rowCount).toBe(3);
		expect((await data(viewer, "PUT", `${base}/${table}/schema`, {})).fieldSchemaList[0].name).toBe("id");
		for (const version of ["", "/v2", "/v3"])
			expect((await data(viewer, "PUT", `${base}${version}/${table}/connection`, {})).foundry.datasetRid).toBe(dataset);
		for (const path of ["statistics/summary", "schema", "connection"]) refused(await call(stranger, "PUT", `${base}/${table}/${path}`, {}));
		refused(await call(viewer, "PUT", `${base}/${table}/schema`, { fieldSchemaList: [{ name: "changed", type: "STRING" }] }));
		expect((await data(owner, "PUT", `${base}/${table}/schema`, {})).fieldSchemaList[0].name).toBe("id");
	});

	test("viewers can read protection settings but not change them", async () => {
		const base = "/branch-service/api/branch/protection";
		await data(owner, "POST", `${base}/batch-set`, { [dataset]: { status: true } });
		await data(owner, "POST", `${base}/project/batch`, { projects: { [project]: { autoProtectNewResources: true } } });
		expect((await data(viewer, "PUT", `${base}/batch-get`, { resourceRids: [dataset] })).results[dataset].status).toBe(true);
		expect((await data(viewer, "PUT", `${base}/project/batch`, { projectRids: [project] })).projects[project].autoProtectNewResources).toBe(true);
		refused(await call(stranger, "PUT", `${base}/batch-get`, { resourceRids: [dataset] }));
		refused(await call(viewer, "POST", `${base}/batch-set`, { [dataset]: { status: false } }));
	});

	test("viewers can load map style metadata", async () => {
		const input = { objectTypes: [`ri.ontology.main.object-type.${large}`], interfaceTypes: [], datasetRid: dataset };
		await data(viewer, "PUT", "/map-rendering-service/api/styleMetadata", input);
		refused(await call(stranger, "PUT", "/map-rendering-service/api/styleMetadata", input));
	});
});

test("a registered table belongs to the user who registered it", async () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const created = await data(owner, "POST", "/tables/api/tables", { datasetRid: rid, name: "registered" });
	expect(created.createdBy).toBe(owner.id);
	await data(owner, "GET", `/tables/api/tables/${created.rid}/schema`);
	refused(await call(stranger, "GET", `/tables/api/tables/${created.rid}/schema`));
});

test("bulk widget lookups only return widgets from readable sets", async () => {
	const base = "/widget-registry/api/widget-sets";
	const set = await data(owner, "POST", base, { name: `widgets-${suffix}`, parentRid: project });
	const widget = await data(owner, "POST", `${base}/${set.rid}/widgets`, { id: `chart-${suffix}` });
	await data(owner, "POST", `${base}/${set.rid}/releases`, { version: "1.0.0" });
	const lookups = [
		["/widgets/bulk", { widgetRids: [widget.rid] }],
		["/widgets/id/bulk", { widgetIds: [widget.id] }],
		["/widgets/releases/bulk", { widgetRids: [widget.rid] }],
		["/parent/bulk", { widgetRids: [widget.rid] }],
	] as const;
	for (const [path, input] of lookups) {
		expect(JSON.stringify(await data(viewer, "PUT", `${base}${path}`, input))).toContain(set.rid);
		expect(JSON.stringify(await data(stranger, "PUT", `${base}${path}`, input))).not.toContain(set.rid);
	}
	expect((await data(viewer, "PUT", `${base}/releases/bulk`, { releases: [{ widgetSetRid: set.rid }] })).releases).toHaveLength(1);
	refused(await call(stranger, "PUT", `${base}/releases/bulk`, { releases: [{ widgetSetRid: set.rid }] }));
});

test("search around results and totals exclude graphs the user cannot read", async () => {
	const name = `around-${suffix}`;
	const rid = await data(owner, "POST", "/opus-server/api/search-around", { name, parentFolderRid: project, searchAround: { startingObjectTypes: [] } });
	const search = (user: User) => data(user, "POST", "/foundry-search/api/opus/search-arounds/v0/search", { query: name });
	expect((await search(viewer)).result[0].indexedSearchAround.searchAroundRid).toBe(rid);
	expect(await search(stranger)).toMatchObject({ result: [], totalHits: 0 });
});

test("client installations are limited to the caller's organizations", async () => {
	const mine = createOrganization(`mine-${suffix}`).rid;
	const other = createOrganization(`other-${suffix}`).rid;
	const builder = { ...(await newUser("a15-builder")), roles: ["organization-application-builder"] };
	const outsider = { ...(await newUser("a15-outsider")), roles: ["organization-application-builder"] };
	setOrganizationMembers(mine, [builder.id]);
	setOrganizationMembers(other, [outsider.id]);
	const admin = await newUser("a15-admin", true);
	const client = await data(admin, "POST", "/third-party-application-service/api/clients", { name: `client-${suffix}` });
	const path = `/multipass/api/client-installations/${client.clientId}?organizationRid=${mine}`;
	await data(builder, "PUT", path, { operations: ["read"] });
	refused(await call(outsider, "PUT", path, { operations: ["write"] }));
	refused(await call(outsider, "GET", path));
	refused(await call(outsider, "GET", `/multipass/api/client-installations?organizationRid=${mine}`));
	refused(await call(outsider, "DELETE", path));
	expect((await data(builder, "GET", path)).installation.operations).toEqual(["read"]);
});

describe("contour datasets", () => {
	const base = "/contour/api";

	test("saving a dataset keeps every row", async () => {
		const ref = await data(owner, "POST", `${base}/refs`, { id: large, refName: "Large" });
		const path = `${base}/datasets/refs/${ref.id.rid}/nodes/${ref.head.id}`;
		const saved = await data(owner, "PUT", `${path}/save-as-dataset`, { datasetName: `large-copy-${suffix}`, folderRid: project });
		const rowsOf = () => files.filter((file) => file.datasetRid === saved.datasetId.rid).at(-1)?.content.trim().split("\n").length;
		expect(rowsOf()).toBe(10_501);
		await data(owner, "PUT", `${path}/update-saved-dataset`, {});
		expect(rowsOf()).toBe(10_501);
	});

	test("a viewer cannot overwrite the dataset saved from a path", async () => {
		const ref = await data(owner, "POST", `${base}/refs`, { id: dataset, refName: "Small" });
		const path = `${base}/datasets/refs/${ref.id.rid}/nodes/${ref.head.id}`;
		const saved = await data(owner, "PUT", `${path}/save-as-dataset`, { datasetName: `small-copy-${suffix}`, folderRid: project });
		const commits = () => transactions.filter((txn) => txn.datasetRid === saved.datasetId.rid).length;
		for (const route of ["update-saved-dataset", "update-saved-dataset-v2", "dynamic/update-saved-dataset"]) refused(await call(viewer, "PUT", `${path}/${route}`, {}));
		expect(commits()).toBe(1);
		await data(owner, "PUT", `${path}/update-saved-dataset`, {});
		expect(commits()).toBe(2);
	});

	test("paths in an analysis follow the analysis permissions", async () => {
		const analysis = await data(owner, "POST", `${base}/analyses/create-analysis-with-ref?name=analysis-${suffix}&parentFolderId=${project}`, { id: dataset, refName: "Path" });
		const refRid = analysis.refs[0].rid as string;
		const ref = await data(owner, "GET", `${base}/refs/${refRid}`);
		const node = `${base}/datasets/refs/${refRid}/nodes/${ref.head.id}`;
		await data(viewer, "POST", `${node}/are-source-datasets-outdated`, {});
		refused(await call(stranger, "POST", `${node}/are-source-datasets-outdated`, {}));
		refused(await call(stranger, "GET", `${base}/datasets/refs/${refRid}/saved-dataset`));
		refused(await call(stranger, "POST", `${base}/datasets/batch/refs/saved-dataset`, [refRid]));
		refused(await call(stranger, "POST", `${base}/datasets/refs/${refRid}`, {}));
		expect(await data(viewer, "POST", `${base}/datasets/refs/${refRid}`, {})).toHaveLength(1);
		refused(await call(viewer, "PUT", `${node}/update-outdated-datasets`, {}));
		refused(await call(viewer, "PUT", `${base}/datasets/refs/${refRid}/enable-project-scope`));
		refused(await call(viewer, "POST", `${base}/datasets/batch/refs/update-outdated-datasets-for-ref-rids`, [refRid]));
		expect((await data(owner, "GET", `${base}/refs/${refRid}`)).version).toEqual(ref.version);
		await data(owner, "PUT", `${node}/update-outdated-datasets`, {});
	});
});

describe("saved explorations", () => {
	const base = "/hubble-server/api/explorations";
	const objectType = () => `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const layoutFor = async (user: User, name: string) =>
		(await data(user, "POST", `${base}/v2/layouts`, { name, layout: { chart: name } })).layout.rid as string;
	const choose = (user: User, type: string, rid: string | undefined, configSelector: unknown) =>
		call(user, "POST", `${base}/modify/${type}`, { updateType: rid ? { type: "set", set: { explorationLayoutRid: rid } } : { type: "unset", unset: {} }, configSelector });
	const configOf = async (user: User, type: string, context?: unknown) =>
		(await data(user, "POST", `${base}/configurations/get/${type}`, { context })).explorationConfig;

	test("a personal default layout only applies to the user who chose it", async () => {
		const type = objectType();
		const admin = await newUser("a15-layout-admin", true);
		const shared = await layoutFor(admin, "shared");
		const mine = await layoutFor(owner, "mine");
		expect((await choose(admin, type, shared, { type: "global", global: {} })).status).toBe(200);
		expect((await choose(owner, type, mine, { type: "user", user: {} })).status).toBe(200);
		expect((await configOf(owner, type)).layoutToUse.rid).toBe(mine);
		const others = await configOf(viewer, type);
		expect(others.userLayout).toBeNull();
		expect(others.layoutToUse.rid).toBe(shared);
		await data(owner, "PUT", `${base}/v2/layouts/${mine}`, { explorationLayout: { chart: "edited" } });
		expect((await configOf(owner, type)).userLayout.explorationLayout.chart).toBe("edited");
		expect((await choose(owner, type, undefined, { type: "user", user: {} })).status).toBe(200);
		expect((await configOf(owner, type)).layoutToUse.rid).toBe(shared);
		expect((await data(owner, "POST", `${base}/v2/layouts/getDefault/${type}`, {})).layout.rid).toBe(shared);
	});

	test("a workspace default layout only applies inside that workspace", async () => {
		const type = objectType();
		const admin = await newUser("a15-workspace-admin", true);
		const rid = await layoutFor(admin, "workspace");
		const workspace = `ri.carbon.main.workspace.${crypto.randomUUID()}`;
		expect((await choose(admin, type, rid, { type: "carbonWorkspace", carbonWorkspace: { carbonWorkspaceRid: workspace } })).status).toBe(200);
		const inside = { type: "carbonWorkspace", carbonWorkspace: { workspaceRid: workspace } };
		expect((await configOf(viewer, type, inside)).layoutToUse.rid).toBe(rid);
		expect((await configOf(viewer, type)).layoutToUse).toBeNull();
	});

	test("comparisons and layouts are saved as resources in the chosen folder", async () => {
		const path = pathOf(resources.find((item) => item.rid === project) as Resource);
		const definition = { type: "v0", v0: { comparisonObjectSets: [] } };
		const comparison = (await data(owner, "POST", `${base}/comparisons`, { name: `cmp-${suffix}`, path, comparisonView: definition })).comparisonView;
		const layout = (await data(owner, "POST", `${base}/v2/layouts`, { name: `layout-${suffix}`, path, layout: { chart: "bar" } })).layout;
		for (const [rid, type] of [[comparison.rid, "comparison-view"], [layout.rid, "exploration-layout"]])
			expect(resources.find((item) => item.rid === rid)).toMatchObject({ parent: project, type, createdBy: owner.id });
		expect((await data(viewer, "POST", `${base}/comparisons/get/${comparison.rid}`, {})).comparisonView.comparisonView).toEqual(definition);
		refused(await call(stranger, "POST", `${base}/comparisons/get/${comparison.rid}`, {}));
		refused(await call(stranger, "POST", `${base}/v2/layouts/get/x/${layout.rid}`, {}));
		refused(await call(viewer, "POST", `${base}/v2/layouts`, { name: "refused", path, layout: {} }));
		expect((await call(owner, "POST", `${base}/v2/layouts`, { name: `layout-${suffix}`, path, layout: {} })).status).toBe(409);
		expect((await call(owner, "POST", `${base}/comparisons`, { name: "lost", path: `${path}/absent`, comparisonView: definition })).status).toBe(404);
	});

	test("a missing exploration uses the error the client falls back on", async () => {
		const response = await call(owner, "POST", `${base}/v2/getExploration/ri.object-set.main.versioned-object-set.${crypto.randomUUID()}`, {});
		expect(response.status).toBe(404);
		expect((await response.json()).errorName).toBe("Explorations:ExplorationNotFound");
	});
});
