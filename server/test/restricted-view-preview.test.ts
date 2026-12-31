import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fallbackUser, userContext } from "../lib/current-user";
import {
	restrictedViewBundleAliases,
	restrictedViewChunkHashes,
} from "../lib/restricted-view-chunks";
import { clearPolicies } from "../lib/rlp-eval";
import { shellChunkBundleAliases } from "../lib/shell-chunks";
import { byRid, txnsOf } from "../lib/store";
import compute from "../services/dataset-compute";
import gateway from "../services/graphql-gateway";
import restrictedView, { restrictedViewApi } from "../services/restricted-view";
import rowLevelPolicy, {
	seededRestrictedViewRid,
} from "../services/row-level-policy-service-api";

const root = join(import.meta.dir, "..", "..");
const datasetRid = "ri.foundry.main.dataset.flights";

const call = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	path: string,
	method: string,
	body?: unknown,
) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	} as never);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const create = async () => {
	const response = await call(
		rowLevelPolicy,
		"/row-level-policy-service/api/restricted-view/create",
		"POST",
		{ datasetRid, branchId: "master", name: "flights rv test" },
	);
	expect(response.status).toBe(200);
	return (await response.json()).restrictedViewRid as string;
};

test("creating a restricted view registers a compass resource", async () => {
	const rid = await create();
	const resource = byRid(rid);
	expect(resource?.type).toBe("restricted-view");
	expect(resource?.name).toBe("flights rv test");
	expect(resource?.parent).toBe(byRid(datasetRid)?.parent);
	const missing = await call(
		rowLevelPolicy,
		"/row-level-policy-service/api/restricted-view/create",
		"POST",
		{ datasetRid: "ri.foundry.main.dataset.nope" },
	);
	expect(missing.status).toBe(404);
});

test("restricted-view service views are compass resources", async () => {
	const response = await call(restrictedView, "/restricted-view/create", "POST", {
		datasetRid,
		name: "direct rv",
	});
	const { restrictedViewRid } = await response.json();
	expect(byRid(restrictedViewRid)?.type).toBe("restricted-view");
	expect(byRid(restrictedViewRid)?.name).toBe("direct rv");
});

test("preview resource query resolves a restricted view branch", async () => {
	const rid = await create();
	const response = await call(gateway, "/graphql-gateway/api/bulk", "POST", {
		query: `query PreviewPageResourceQuery($rid: RID!) { resourceMetadata(rid: $rid) { rid path branch(branchName: "master") { branch { __typename ... on RestrictedViewBranch { schema { _id } latestTransaction { rid } hasTransaction backingDataset { rid } } } } } }`,
		variables: { rid },
	});
	const event = (await response.text()).trim().replace(/^data:/, "");
	const metadata = JSON.parse(event).data.resourceMetadata;
	expect(metadata.path).toContain("flights rv test");
	const branch = metadata.branch.branch;
	expect(branch.__typename).toBe("RestrictedViewBranch");
	expect(branch.schema).not.toBeNull();
	expect(branch.hasTransaction).toBe(true);
	expect(branch.latestTransaction.rid).toBeTruthy();
	expect(branch.backingDataset.rid).toBe(datasetRid);
});

test("contour computes rows for a restricted view description", async () => {
	const rid = await create();
	const base = `/contour/api/results/v3/owning-rid/${encodeURIComponent(rid)}`;
	const created = await call(compute, `${base}/compute-custom`, "POST", {
		descriptionToCompute: { type: "restrictedView", restrictedViewRid: rid },
		limit: 1000,
	});
	expect(created.status).toBe(200);
	const { jobId } = await created.json();
	const result = await (await call(compute, `${base}/jobs/${jobId}`, "GET")).json();
	expect(result.latitudeResult.resultSize).toBeGreaterThan(0);
	for (const column of result.latitudeResult.columnTypes)
		expect(column.customMetadata).toEqual({});
	const other = await call(compute, `${base}/compute-custom`, "POST", {
		descriptionToCompute: {
			type: "restrictedView",
			restrictedViewRid: "ri.gps.main.restricted-view.other",
		},
	});
	expect(other.status).toBe(400);
});

test("contour applies the restricted view row policy", async () => {
	const rid = await create();
	const base = `/contour/api/results/v3/owning-rid/${encodeURIComponent(rid)}`;
	const viewer = { ...fallbackUser, id: "rv-viewer", username: "rv-viewer", isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] };
	const rows = () => userContext.run(viewer, async () => {
		const created = await call(compute, `${base}/compute-custom`, "POST", {
			descriptionToCompute: { type: "restrictedView", restrictedViewRid: rid },
		});
		const { jobId } = await created.json();
		const result = await (await call(compute, `${base}/jobs/${jobId}`, "GET")).json();
		return result.latitudeResult.resultSize as number;
	});
	const all = await rows();
	expect(all).toBeGreaterThan(0);
	const policyPath = `/row-level-policy-service/api/granular-permissions/resources/${rid}/operations/gps:view`;
	await call(rowLevelPolicy, policyPath, "POST", { condition: { type: "false", false: {} } });
	expect(await rows()).toBe(0);
	await call(rowLevelPolicy, policyPath, "POST", { condition: { type: "true", true: {} } });
	expect(await rows()).toBe(all);
});

test("history pages committed transactions and compare resolves a branch", async () => {
	const rid = await create();
	const history = await (
		await call(rowLevelPolicy, `/row-level-policy-service/api/restricted-view/views/${rid}/history`, "GET")
	).json();
	const [first] = history.restrictedViewTransactionMetadatas;
	expect(first.state.type).toBe("committed");
	expect(first.finishTime).toBeTruthy();
	expect(first.startUserId).toBeTruthy();
	const response = await call(gateway, "/graphql-gateway/api/bulk", "POST", {
		query: `query Q($rid: RID!) { resourceMetadata(rid: $rid) { branch(branchName: "rv-branch") { branch { __typename ... on RestrictedViewBranch { name version isSevered globalBranch { name } } } } } }`,
		variables: { rid },
	});
	const event = (await response.text()).trim().replace(/^data:/, "");
	const branch = JSON.parse(event).data.resourceMetadata.branch.branch;
	expect(branch.name).toBe("rv-branch");
	expect(branch.globalBranch.name).toBe("rv-branch");
	expect(branch.isSevered).toBe(false);
});

test("restricted view compute applies row and column policy and isolates jobs", async () => {
	const rid = await create();
	const gps = "/row-level-policy-service/api/granular-permissions/resources";
	const condition = {
		type: "comparison",
		comparison: {
			left: { type: "property", property: "origin" },
			operator: "EQUAL",
			right: { type: "constant", constant: { type: "string", string: { value: "JFK" } } },
		},
	};
	const attached = await call(rowLevelPolicy, `${gps}/${rid}/operations/gps%3Aview`, "POST", {
		condition,
		columnPolicies: { dest: { type: "false", false: {} } },
	});
	expect(attached.status).toBe(200);
	const base = `/contour/api/results/v3/owning-rid/${rid}`;
	const user = { ...fallbackUser, id: "preview-user", isAdmin: false, roles: [], directRoles: [] };
	const other = { ...user, id: "other-user" };
	try {
		const jobId = await userContext.run(user, async () => {
			const response = await call(compute, `${base}/compute-custom`, "POST", {
				descriptionToCompute: { type: "restrictedView", restrictedViewRid: rid },
			});
			expect(response.status).toBe(200);
			return (await response.json()).jobId as string;
		});
		const result = await userContext.run(user, async () =>
			(await (await call(compute, `${base}/jobs/${jobId}`, "GET")).json()).latitudeResult,
		);
		expect(result.resultSize).toBe(1);
		expect(result.results[result.columns.indexOf("origin")]).toEqual(["JFK"]);
		expect(result.results[result.columns.indexOf("dest")]).toEqual([null]);
		const denied = await userContext.run(other, () => call(compute, `${base}/jobs/${jobId}`, "GET"));
		expect(denied.status).toBe(404);
		const adminJob = await call(compute, `${base}/compute-custom`, "POST", {
			descriptionToCompute: { type: "restrictedView", restrictedViewRid: rid },
		});
		const adminResult = await (await call(compute, `${base}/jobs/${(await adminJob.json()).jobId}`, "GET")).json();
		expect(adminResult.latitudeResult.resultSize).toBe(3);
	} finally {
		clearPolicies(rid);
	}
});

test("restricted view aliases chunk 65939 to the resource title patch", () => {
	const aliases = restrictedViewBundleAliases();
	for (const [chunk, hash] of Object.entries(restrictedViewChunkHashes)) {
		expect(aliases[`${hash}.js`].from).toBe(
			`../../patches/restricted-view/${chunk}.js`,
		);
		const source = readFileSync(
			join(root, "patches", "restricted-view", `${chunk}.js`),
			"utf8",
		);
		expect(source).toContain("foundryRestrictedViewAppJsonpFunction");
		const pushed: unknown[] = [];
		new Function("self", source)({
			foundryRestrictedViewAppJsonpFunction: {
				push: (entry: unknown) => pushed.push(entry),
			},
		});
		const [[chunks, modules]] = pushed as [[string[], Record<string, unknown>]];
		expect(chunks).toEqual([chunk]);
		expect(typeof modules["497901"]).toBe("function");
	}
	const runtime = join(
		root,
		"bundles",
		"frontend",
		"cc293ab172bf8f1a94cc9b4a3f10224173f289ebc558f81a8770600bd1155952.js",
	);
	if (existsSync(runtime))
		expect(readFileSync(runtime, "utf8")).toContain(
			`65939:"${restrictedViewChunkHashes["65939"]}"`,
		);
});

test("a flights restricted view is seeded as a compass resource", async () => {
	const resource = byRid(seededRestrictedViewRid);
	expect(resource?.type).toBe("restricted-view");
	expect(resource?.parent).toBe(byRid(datasetRid)?.parent);
	const response = await call(
		rowLevelPolicy,
		`/row-level-policy-service/api/restricted-view/views/${seededRestrictedViewRid}/metadata`,
		"GET",
	);
	expect(response.status).toBe(200);
	expect((await response.json()).datasetRid).toBe(datasetRid);
});

test("preview reads committed backing transaction metadata through the routed service", async () => {
	const backing = txnsOf(datasetRid).find(
		(txn) => txn.branchId === "master" && txn.status === "COMMITTED",
	);
	expect(backing).toBeDefined();
	const base = `${restrictedViewApi.prefix}/views/${seededRestrictedViewRid}/transactions`;
	const response = await call(restrictedViewApi, `${base}/${backing?.rid}/metadata`, "GET");
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		restrictedViewRid: seededRestrictedViewRid,
		restrictedViewTransactionRid: backing?.rid,
		datasetRid,
		branchId: "master",
		startTime: backing?.startedAt,
		finishTime: backing?.closedAt ?? backing?.startedAt,
		startUserId: byRid(datasetRid)?.createdBy,
		state: { type: "committed", committed: { branchId: "master" } },
	});
	const unrelated = txnsOf("ri.foundry.main.dataset.airports")[0];
	expect(unrelated).toBeDefined();
	for (const rid of ["missing", unrelated.rid]) {
		expect((await call(restrictedViewApi, `${base}/${rid}/metadata`, "GET")).status).toBe(404);
	}
	const missingView = `${restrictedViewApi.prefix}/views/missing/transactions/${backing?.rid}/metadata`;
	expect((await call(restrictedViewApi, missingView, "GET")).status).toBe(404);
});

test("restricted-view shell and about tab chunks are served from patches", () => {
	const aliases = shellChunkBundleAliases();
	for (const [chunk, hash] of [
		["80138", "1169a5c40314cbbe44e6dbcfbc071e269d18a74f8c6b572871fd3a9a80ba421a"],
		["92582", "c50db1382ae572f0c6bb50d8c40bb5c23a4aa857037590d32eb47b52bcbcc864"],
		["96855", "019ee9e728f27e04720c514b8e332b674d45982f0667ecf84f0897c374594745"],
		["99731", "321dccf65727b6c8afe11fc99c6387591883bf483fcb29a6631a95b2db54d6ad"],
		["20592", "5f3f4e071673b3c443ec83c179717ae279220758bda730a296fdefa02606bfda"],
	]) {
		expect(aliases[`${hash}.js`]?.from).toBe(`../../patches/restricted-view/${chunk}.js`);
		const source = readFileSync(join(root, "patches", "restricted-view", `${chunk}.js`), "utf8");
		expect(source).toContain("foundryRestrictedViewAppJsonpFunction");
	}
	const about = readFileSync(join(root, "patches", "restricted-view", "99731.js"), "utf8");
	expect(about).toContain("79794:");
	expect(about).toContain('r(519676),a="ERR_SLS_ASSET_EXTERNAL_SCRIPT_NOT_PROVIDED"');
});
