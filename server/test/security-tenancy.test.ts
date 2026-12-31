import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { authorize, claim, operationFor, WRITE, createOrganization, filterResponse, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { recordAudit } from "../lib/audit";
import postWrites from "../lib/post-writes.json";
import { dispatch, loadServices, type Service } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.st-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.st-a-${suffix}`;
const projectB = `ri.compass.main.folder.st-b-${suffix}`;
const datasetB = `ri.foundry.main.dataset.st-b-${suffix}`;
const txnA = `ri.foundry-catalog.main.transaction.st-a-${suffix}`;
const branchA = `ri.foundry-catalog.main.branch.st-a-${suffix}`;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin,
});

let alice: CurrentUser;
let carol: CurrentUser;
let bob: CurrentUser;
let viewer: CurrentUser;
let adminA: CurrentUser;
let adminB: CurrentUser;
let services: Service[];
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const resource = (rid: string, type: Resource["type"], parent: string | null, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: now, updatedAt: now });
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `st-alice-${suffix}`, isAdmin: false });
	const c = await createUser({ username: `st-carol-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `st-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	carol = as(c);
	bob = as(b);
	const v = await createUser({ username: `st-viewer-${suffix}`, isAdmin: false });
	const aa = await createUser({ username: `st-admin-a-${suffix}`, isAdmin: true });
	const ab = await createUser({ username: `st-admin-b-${suffix}`, isAdmin: true });
	viewer = as(v);
	adminA = as(aa, true);
	adminB = as(ab, true);
	const orgA = createOrganization(`org-a-${suffix}`);
	const orgB = createOrganization(`org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id, c.id, v.id, aa.id]);
	setOrganizationMembers(orgB.rid, [b.id, ab.id]);
	resource(projectA, "compass-project", "ri.compass.main.folder.0", a.id);
	resource(datasetA, "dataset", projectA, a.id);
	resource(projectB, "compass-project", "ri.compass.main.folder.0", b.id);
	resource(datasetB, "dataset", projectB, b.id);
	const now = new Date().toISOString();
	branches.push({ id: "master", rid: branchA, datasetRid: datasetA, parentBranchId: null, createdAt: now });
	transactions.push({
		rid: txnA,
		datasetRid: datasetA,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now,
		closedAt: now,
	});
	const content = "id,region,secret\n1,eu,x\n2,us,y\n";
	files.push({ path: "part-0.csv", datasetRid: datasetA, transactionRid: txnA, sizeBytes: content.length, content });
	schemas.push({
		datasetRid: datasetA,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: true },
			{ name: "region", type: "STRING", nullable: true },
			{ name: "secret", type: "STRING", nullable: true },
		],
	});
	services = await loadServices();
	state.roleGrants[projectA] = [
		{ role: "compass:manage", principal: { type: "USER", id: a.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

describe("authorize", () => {
	test("owner in the same org may read and write", async () => {
		const read = await userContext.run(alice, () => authorize(datasetA));
		expect(read.allowed).toBe(true);
		const write = await userContext.run(alice, () => authorize(datasetA, "compass:write-resource"));
		expect(write.allowed).toBe(true);
	});

	test("an org member without a role is denied by role", async () => {
		const decision = await userContext.run(carol, () => authorize(datasetA));
		expect(decision).toMatchObject({ allowed: false, reason: "role" });
	});

	test("another org is denied by organization, even with a grant", async () => {
		const decision = await userContext.run(bob, () => authorize(datasetA));
		expect(decision).toMatchObject({ allowed: false, reason: "organization" });
	});

	test("branch, transaction and object type rids resolve to the dataset", async () => {
		for (const rid of [branchA, txnA, `ri.ontology.main.object-type.st-a-${suffix}`]) {
			const decision = await userContext.run(bob, () => authorize(rid));
			expect(decision.resource).toBe(datasetA);
			expect(decision.allowed).toBe(false);
		}
	});
});

describe("entry guard on every service", () => {
	test("every service refuses a foreign org and an unauthorised user", async () => {
		const failures: string[] = [];
		for (const svc of services) {
			const foreign = await call(bob, "GET", `${svc.prefix}/${datasetA}`);
			if (foreign.status !== 404) failures.push(`${svc.name} foreign ${foreign.status}`);
			const unauthorised = await call(carol, "GET", `${svc.prefix}/${datasetA}`);
			if (unauthorised.status !== 403) failures.push(`${svc.name} unauthorised ${unauthorised.status}`);
		}
		expect(failures).toEqual([]);
		expect(services.length).toBeGreaterThan(200);
	});

	test("body rids are checked too", async () => {
		const response = await call(bob, "POST", "/compass/api/batch/resources", [datasetA]);
		expect(response.status).toBe(404);
	});
});

describe("compass", () => {
	test("listings hide the other org's projects", async () => {
		const names = async (user: CurrentUser) => {
			const response = await call(user, "GET", "/compass/api/folders/ri.compass.main.folder.0/children?limit=1000");
			const body = (await response.json()) as { values?: Array<{ rid: string }> };
			return (body.values ?? []).map((v) => v.rid);
		};
		expect(await names(alice)).toContain(projectA);
		expect(await names(alice)).not.toContain(projectB);
		expect(await names(bob)).toContain(projectB);
		expect(await names(bob)).not.toContain(projectA);
	});

	test("search hides the other org's resources", async () => {
		const response = await call(bob, "POST", "/compass/api/search?limit=1000", { text: `st-a-${suffix}` });
		const body = (await response.json()) as Array<{ result: { rid: string } }>;
		expect(body.map((r) => r.result.rid)).not.toContain(datasetA);
	});
});

describe("catalog", () => {
	test("owner reads the dataset, other org gets 404, member without role gets 403", async () => {
		const path = `/foundry-catalog/api/catalog/datasets/${datasetA}`;
		expect((await call(alice, "GET", path)).status).toBe(200);
		expect((await call(bob, "GET", path)).status).toBe(404);
		expect((await call(carol, "GET", path)).status).toBe(403);
	});
});

describe("data-proxy", () => {
	test("csv download is gated", async () => {
		const path = `/foundry-data-proxy/api/dataproxy/datasets/${datasetA}/branches/master/csv?includeColumnNames=true`;
		const own = await call(alice, "GET", path);
		expect(own.status).toBe(200);
		expect(await own.text()).toContain("region");
		expect((await call(bob, "GET", path)).status).toBe(404);
		expect((await call(carol, "GET", path)).status).toBe(403);
	});
});

describe("sql-server", () => {
	test("sql over another org's dataset is refused by the executor", async () => {
		const query = { query: `SELECT * FROM \`${datasetA}\`` };
		const own = await call(alice, "POST", "/foundry-sql-server/api/queries", query);
		expect(own.status).toBe(200);
		const foreign = await call(bob, "POST", "/foundry-sql-server/api/queries", query);
		expect([403, 404]).toContain(foreign.status);
		const unauthorised = await call(carol, "POST", "/foundry-sql-server/api/queries", query);
		expect([403, 404]).toContain(unauthorised.status);
	});

	test("row and column policies apply to sql reads and block raw exports", async () => {
		attachPolicy(datasetA, "gps:view", { condition: { type: "true" }, columnPolicies: { secret: { type: "false" } } });
		const response = await call(alice, "POST", "/foundry-sql-server/api/queries", {
			query: `SELECT id, secret FROM \`${datasetA}\``,
		});
		const body = (await response.json()) as { rows: unknown[][] };
		expect(body.rows.length).toBe(2);
		expect(body.rows.every((row) => row[1] === null)).toBe(true);
		const exported = await call(alice, "GET", `/fossantir/api/export/${datasetA}?format=csv`);
		expect(exported.status).toBe(403);
		const proxied = await call(alice, "GET", `/foundry-data-proxy/api/dataproxy/datasets/${datasetA}/branches/master/csv`);
		expect(proxied.status).toBe(403);
		clearPolicies(datasetA);
	});
});

describe("exports", () => {
	test("dataset export is gated", async () => {
		const path = `/fossantir/api/export/${datasetA}?format=csv`;
		expect((await call(alice, "GET", path)).status).toBe(200);
		expect((await call(bob, "GET", path)).status).toBe(404);
		expect((await call(carol, "GET", path)).status).toBe(403);
	});
});

describe("objects and ontology", () => {
	test("object reads by type api name are gated", async () => {
		const path = `/api/v2/ontologies/default/objects/st-a-${suffix}`;
		expect((await call(alice, "GET", path)).status).toBe(200);
		expect((await call(bob, "GET", path)).status).toBe(404);
		expect((await call(carol, "GET", path)).status).toBe(403);
	});

	test("object rids in a body resolve to the backing dataset", async () => {
		const objectRid = `ri.phonograph2-objects.main.object.st-a-${suffix}.1`;
		const response = await call(bob, "POST", "/actions/api/actions/bulk-validate", { requests: [{ objectRid }] });
		expect(response.status).toBe(404);
	});
});

describe("builds and pipelines", () => {
	test("starting a build on another org's dataset is refused", async () => {
		const response = await call(bob, "POST", "/build2/api/builds/create", { outputs: [datasetA] });
		expect(response.status).toBe(404);
		const own = await call(carol, "POST", "/build2/api/builds/create", { outputs: [datasetA] });
		expect(own.status).toBe(403);
	});

	test("build history is filtered by visibility", async () => {
		const response = await call(bob, "GET", "/build2/api/builds/graph");
		const body = (await response.json()) as unknown;
		expect(JSON.stringify(body)).not.toContain(datasetA);
	});
});

describe("aip", () => {
	test("agents cannot be pointed at another org's data", async () => {
		const response = await call(bob, "POST", "/aip-agents/api/agents/create", { retrievalContext: { datasetRid: datasetA } });
		expect(response.status).toBe(404);
	});
});

describe("organizations api", () => {
	test("non-admins cannot manage organizations", async () => {
		expect((await call(alice, "GET", "/fossantir/api/organizations")).status).toBe(403);
		const current = await call(alice, "GET", "/fossantir/api/organizations/current");
		expect(((await current.json()) as { confined: boolean }).confined).toBe(true);
	});
});

describe("explicit write checks", () => {
	test("a viewer reads but cannot write through catalog or compass", async () => {
		expect((await call(viewer, "GET", `/foundry-catalog/api/catalog/datasets/${datasetA}`)).status).toBe(200);
		const txn = await call(viewer, "POST", `/foundry-catalog/api/catalog/datasets/${datasetA}/transactions`, {});
		expect(txn.status).toBe(403);
		const rename = await call(viewer, "POST", `/compass/api/resources/${datasetA}/name`, { name: "renamed" });
		expect(rename.status).toBe(403);
		const created = await call(viewer, "POST", "/foundry-catalog/api/catalog/datasets", {
			path: `/x-${suffix}`,
			parentFolderRid: projectA,
		});
		expect(created.status).toBe(403);
	});

	test("a viewer cannot start builds, upload files or apply actions", async () => {
		expect((await call(viewer, "POST", "/build2/api/builds", { datasetRid: datasetA })).status).toBe(403);
		const upload = await call(
			viewer,
			"POST",
			`/foundry-data-proxy/api/dataproxy/datasets/${datasetA}/transactions/${txnA}/putFile?logicalPath=x.csv`,
		);
		expect(upload.status).toBe(403);
		const apply = await call(viewer, "POST", "/actions/api/actions", {
			actionTypeRid: "ri.actions.main.action-type.none",
			parameters: { target: `ri.phonograph2-objects.main.object.st-a-${suffix}.1` },
		});
		expect(apply.status).toBe(403);
	});

	test("the owner can write", async () => {
		const rename = await call(alice, "POST", `/compass/api/resources/${datasetA}/name`, { name: `st-a-${suffix}` });
		expect(rename.status).toBe(200);
	});
});

describe("response filtering", () => {
	test("lists and rid-keyed maps drop the other org's entries", async () => {
		const response = Response.json({
			values: [{ rid: datasetA }, { rid: datasetB }, { name: "plain" }],
			byRid: { [datasetA]: 1, [datasetB]: 2 },
			rids: [datasetA, datasetB],
			runs: [{ buildRid: "ri.build2.main.build.x", datasetRid: datasetA }],
			links: [{ rid: datasetB, parentRid: datasetA, name: "kept" }],
		});
		const filtered = await userContext.run(bob, () => filterResponse(response));
		expect(await filtered.json()).toEqual({
			values: [{ rid: datasetB }, { name: "plain" }],
			byRid: { [datasetB]: 2 },
			rids: [datasetB],
			runs: [],
			links: [{ rid: datasetB, name: "kept" }],
		});
	});
});

describe("owned records", () => {
	test("connections are scoped to the creating org", async () => {
		const created = await call(adminB, "POST", "/fossantir/api/connections", {
			name: `st-conn-${suffix}`,
			type: "duckdb",
			config: {},
		});
		expect(created.status).toBe(201);
		const { rid } = (await created.json()) as { rid: string };
		const listA = await call(adminA, "GET", "/fossantir/api/connections");
		expect(JSON.stringify(await listA.json())).not.toContain(rid);
		const listB = await call(adminB, "GET", "/fossantir/api/connections");
		expect(JSON.stringify(await listB.json())).toContain(rid);
		expect((await call(adminA, "GET", `/fossantir/api/connections/${rid}`)).status).toBe(404);
	});

	test("secrets are scoped to the creating org", async () => {
		const secret = await call(adminB, "POST", "/fossantir/api/connections/credentials", {
			id: `st-secret-${suffix}`,
			secret: "s3cret",
		});
		expect(secret.status).toBe(201);
		const reuse = await call(adminA, "POST", "/fossantir/api/connections", {
			name: `st-conn-a-${suffix}`,
			type: "postgres",
			config: { url: "postgres://x@localhost:5432/x" },
			secretRef: `cred:connection/st-secret-${suffix}`,
		});
		expect(reuse.status).toBe(404);
	});

	test("records claimed under a project inherit its org", async () => {
		const rid = `ri.marketplace.main.installation.st-${suffix}`;
		userContext.run(alice, () => claim(rid, "installation", alice, projectA));
		expect((await userContext.run(bob, () => authorize(rid))).reason).toBe("organization");
		expect((await userContext.run(carol, () => authorize(rid))).allowed).toBe(true);
	});
});

describe("classified write operations", () => {
	test("writes named like reads are classified as writes", () => {
		expect(operationFor("POST", `/compass/api/shares/links/${datasetA}`)).toBe(WRITE);
		expect(operationFor("POST", `/artifacts/api/repositories/${datasetA}/getOrCreateClone`)).toBe(WRITE);
		expect(operationFor("POST", "/notifications/api/notifications/acknowledge")).toBe(WRITE);
		expect(operationFor("POST", `/workshop/api/modules/v2/${datasetA}/versions-published-or-latest`)).not.toBe(WRITE);
	});

	test("a viewer cannot create a share link through getOrCreateLink", async () => {
		const response = await call(viewer, "POST", `/compass/api/shares/links/${datasetA}`, {});
		expect(response.status).toBe(403);
	});

	test("every service with a resolved write operation refuses a viewer", async () => {
		const failures: string[] = [];
		const covered = new Set<string>();
		for (const entry of postWrites as Array<{ resolved: string[]; operations: string[] }>) {
			for (const full of entry.resolved) {
				if (!/\{[^}]*(rid|Rid|id|Id)\}/.test(full)) continue;
				const svc = services.find((s) => full === s.prefix || full.startsWith(`${s.prefix}/`));
				if (!svc || covered.has(svc.name)) continue;
				covered.add(svc.name);
				const path = full.replace(/\{[^}]+\}/g, datasetA);
				const response = await call(viewer, "POST", path, {});
				if (response.status !== 403) failures.push(`${svc.name} ${entry.operations[0]} ${response.status}`);
			}
		}
		expect(failures).toEqual([]);
		expect(covered.size).toBeGreaterThan(20);
	});
});

describe("audit", () => {
	test("entries carry the actor's organization and org admins see only their org", async () => {
		await recordAudit({ action: `st.audit.${suffix}`, outcome: "success", actor: alice, rid: datasetA });
		const page = async (user: CurrentUser) => {
			const response = await call(user, "GET", `/fossantir/api/audit-log?action=st.audit.${suffix}`);
			return ((await response.json()) as { values: Array<{ organization: string | null; detail: Record<string, unknown> }> })
				.values;
		};
		const seenByA = await page(adminA);
		expect(seenByA.length).toBe(1);
		expect(seenByA[0].organization).toMatch(/^ri\.multipass\.\.organization\./);
		expect(seenByA[0].detail.organization).toBe(seenByA[0].organization);
		expect(await page(adminB)).toEqual([]);
	});
});
