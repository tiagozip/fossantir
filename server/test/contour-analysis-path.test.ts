import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { getRef, insertNode } from "../lib/contour-paths";
import { currentUser } from "../lib/current-user";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { resources } from "../lib/store";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";

registerExtraSeed();
beforeAll(async () => { await loadServices(); });

const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeInstanceOf(Response);
	return response as Response;
};
const data = async (path: string, method = "GET", value?: unknown) => {
	const response = await call(path, method, value);
	expect(response.status).toBe(200);
	return response.json();
};
const create = async () => (await data("/analyses/create-analysis/v3?name=Original&parentFolderId=ri.compass.main.folder.0", "POST")).rid as string;

test("analysis metadata setters survive reads and the persisted contour snapshot", async () => {
	const rid = await create();
	const base = `/analyses/${rid}`;
	await data(`/analyses/${rid}/metadata/name`, "PUT", "Renamed");
	expect(resources.find((resource) => resource.rid === rid)?.name).toBe("Renamed");
	const settings = [
		[`/analyses/${rid}/metadata/set-analysis-force-dashboard-for-viewers/true`, "forceDashboardForViewers", true],
		[`/analyses/${rid}/metadata/set-analysis-should-autopropagate/false`, "shouldAnalysisAutopropagate", false],
		[`/analyses/${rid}/metadata/set-analysis-should-update-on-open/true`, "shouldAnalysisUpdateOnOpen", true],
		[`/analyses/${rid}/metadata/set-default-analysis-view-mode/EDIT`, "defaultAnalysisViewMode", "EDIT"],
		[`/analyses/${rid}/metadata/set-default-analysis-view/DASHBOARD`, "defaultAnalysisView", "DASHBOARD"],
		[`/analyses/${rid}/metadata/set-display-timezone/Europe%2FLondon/false`, "displayTimezone", "Europe/London"],
		[`/analyses/${rid}/metadata/should-use-creator-for-permissions/true`, "shouldUseCreatorForPermissions", true],
	] as const;
	for (const [path, field, value] of settings) {
		await data(path, "PUT");
		expect((await data(base))[field]).toBe(value);
	}
	expect((await data(base)).shouldUseBrowserTimezone).toBe(false);
	expect((await call(`/analyses/${rid}/tags`, "PUT", ["finance", "review"])).status).toBe(204);
	expect((await call(`/analyses/${rid}/tags`, "PUT", { tags: "invalid" })).status).toBe(400);
	expect((await data(base)).tags).toEqual(["finance", "review"]);
	const snapshot = await kvGet<{ analyses: Array<{ id: { rid: string }; tags: string[] }> }>("contour", "state");
	expect(snapshot?.analyses.find((a) => a.id.rid === rid)?.tags).toEqual(["finance", "review"]);
	await data(`/analyses/${rid}/session/owner/metadata/try-set-analysis-should-autopropagate`, "PUT");
	expect((await data(base)).shouldAnalysisAutopropagate).toBe(true);
	await call(`/lock/${rid}/session/owner/acquire-analysis-lock`, "POST");
	expect((await call(`/analyses/${rid}/session/other/metadata/try-set-analysis-should-autopropagate`, "PUT")).status).toBe(409);
});

test("parameter groups and ordering mutate real analysis parameters", async () => {
	const rid = await create();
	const base = `/analyses/${rid}`;
	const added = await data(`/analyses/${rid}/metadata/parameters/add`, "POST", { name: "country", type: "STRING", defaultValue: "UK" });
	const parameter = added.parameters[0];
	await data(`/analyses/${rid}/metadata/parameters/${parameter.id.id}`, "PUT", { defaultValue: "FR" });
	expect((await data(base)).parameters[0].defaultValue).toBe("FR");
	const grouped = await data(`/analyses/${rid}/metadata/parameterGroups/add`, "POST", { name: "Region", parameters: [parameter.id] });
	const groupId = grouped.parameterGroups[0].id;
	await data(`/analyses/${rid}/metadata/parameterGroups/${groupId}`, "PUT", { name: "Geography", parameters: [parameter.id] });
	expect((await data(base)).parameterGroups[0].name).toBe("Geography");
	await data(`/analyses/${rid}/metadata/parameterGroups`, "PUT", { parameterGroups: [{ id: groupId, name: "Final", parameters: [parameter.id] }] });
	await data(`/analyses/${rid}/metadata/parameterGroups/ordering/true`, "PUT");
	await data(`/analyses/${rid}/metadata/parameters/ungrouped-ordering`, "PUT", { parametersOrdering: [parameter.id.id] });
	expect((await call(`/analyses/${rid}/metadata/parameterGroups`, "PUT", { parameterGroups: [null] })).status).toBe(400);
	expect((await call(`/analyses/${rid}/metadata/parameters/ungrouped-ordering`, "PUT", { parametersOrdering: "invalid" })).status).toBe(400);
	const loaded = await data(base);
	expect(loaded.parameterGroups).toEqual([{ id: groupId, name: "Final", parameters: [parameter.id] }]);
	expect(loaded.respectParameterGroupOrdering).toBe(true);
	expect(loaded.ungroupedParametersOrdering).toEqual([parameter.id.id]);
	await data(`/analyses/${rid}/metadata/parameters/${parameter.id.id}`, "DELETE");
	const removed = await data(base);
	expect(removed.parameters).toEqual([]);
	expect(removed.parameterGroups[0].parameters).toEqual([]);
	expect(removed.ungroupedParametersOrdering).toEqual([]);
	expect((await call(`/analyses/${rid}/metadata/parameters/missing`, "PUT", {})).status).toBe(404);
});

test("refs can be positioned, reordered, deeply copied and detached", async () => {
	const rid = await create();
	const base = `/analyses/${rid}`;
	const first = await data("/refs", "POST", { id: "ri.foundry.main.dataset.orders", refName: "First" });
	const second = await data("/refs", "POST", { id: "ri.foundry.main.dataset.orders", refName: "Second" });
	await data(`/analyses/${rid}/metadata/refs`, "POST", { refId: first.id.rid });
	await data(`/analyses/${rid}/metadata/batch-refs`, "POST", [{ refId: second.id.rid, position: 0 }]);
	expect((await data(base)).refs).toEqual([second.id, first.id]);
	await data(`/analyses/${rid}/metadata/reorder`, "PUT", [first.id, second.id]);
	for (const invalid of [{ refs: "invalid" }, [second.id, second.id], [second.id, { rid: "missing" }]]) {
		expect((await call(`/analyses/${rid}/metadata/reorder`, "PUT", invalid)).status).toBe(400);
	}
	expect((await data(base)).refs).toEqual([first.id, second.id]);
	const copy = await data(`/analyses/${rid}/copy`, "POST", { refsToCopy: [first.id.rid] });
	const copied = await data(`/analyses/${copy.newAnalysisId.rid}`);
	expect(copied.refs).toHaveLength(1);
	expect(copied.refs[0]).not.toEqual(first.id);
	expect(getRef(copied.refs[0].rid)?.nodes).toEqual(getRef(first.id.rid)?.nodes);
	const destination = await create();
	const copiedRef = await data(`/analyses/${rid}/refs/${second.id.rid}/destination/${destination}/copy?sourceNodeId=${second.head.id}`, "POST");
	expect(copiedRef).not.toEqual(second.id);
	expect((await data(`/analyses/${destination}`)).refs).toEqual([copiedRef]);
	const cloned = getRef(copiedRef.rid);
	if (!cloned) throw new Error("missing cloned ref");
	cloned.nodes[0].boardState.independent = true;
	expect(getRef(second.id.rid)?.nodes[0].boardState.independent).toBeUndefined();
	expect((await call(`/analyses/${rid}/refs/${first.id.rid}`, "DELETE")).status).toBe(204);
	expect((await data(base)).refs).toEqual([second.id]);
	expect((await data(`/analyses/${rid}/session/s/try-fix-out-of-sync-refs`, "POST")).type).toBe("noOutOfSyncRefsInAnalysis");
	const ref = getRef(second.id.rid);
	if (!ref) throw new Error("missing ref");
	ref.head.id = "stale-head";
	expect((await data(`/analyses/${rid}/session/s/try-fix-out-of-sync-refs`, "POST")).type).toBe("fixedOutOfSyncRefs");
	expect(ref.head.id).toBe(ref.nodes.at(-1)?.id);
});

test("row-level ACL information reflects policies attached to the source dataset", async () => {
	const rid = await create();
	const dataset = "ri.foundry.main.dataset.orders";
	const ref = await data("/refs", "POST", { id: dataset });
	await data(`/analyses/${rid}/metadata/refs`, "POST", { refId: ref.id.rid });
	clearPolicies(dataset);
	expect(await data(`/analyses/${rid}/row-level-acl-info`)).toEqual({ hasRowLevelAcl: false });
	try {
		attachPolicy(dataset, "gps:view", { type: "deny" });
		expect(await data(`/analyses/${rid}/row-level-acl-info`)).toEqual({ hasRowLevelAcl: true });
	} finally { clearPolicies(dataset); }
});

const creationPaths = [
	"/analyses/create-analysis/v2",
	"/analyses/create-analysis/v4",
	"/analyses/create-autosaved-analysis",
	"/analyses/create-autosaved-analysis/v2",
	"/analyses/create-autosaved-analysis/v3",
] as const;

for (const path of creationPaths) {
	test(`${path} persists requested identity, name, context and markings`, async () => {
		const rid = `ri.contour.main.analysis.${crypto.randomUUID()}`;
		const parent = "ri.compass.main.folder.0";
		const context = "ri.foundry.main.dataset.orders";
		const autosaved = path.includes("autosaved");
		const query = new URLSearchParams({ analysisRid: rid, name: "Created analysis" });
		if (autosaved) query.set("contextRid", context);
		else query.set("parentFolderId", parent);
		const markingCall = async (suffix: string, value: unknown) => {
			const url = new URL(`http://localhost/multipass/api/authz/markings/categories/${suffix}`);
			const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) }), url, url.pathname);
			if (!response?.ok) throw new Error(`marking setup: ${response?.status}`);
			return response.json();
		};
		const { category } = await markingCall("v2", { displayName: `classification-${rid}` });
		const markingIds: string[] = [];
		for (const displayName of ["review", "internal"]) {
			const { marking } = await markingCall(`${category.id}/markings/v2`, { displayName, principalIdsToGrant: [currentUser().id] });
			markingIds.push(marking.id);
			query.append("markings", marking.id);
		}
		expect(await data(`${path}?${query}`, "POST")).toEqual({ rid });
		const loaded = await data(`/analyses/${rid}`);
		expect(loaded.name).toBe("Created analysis");
		expect(loaded.markings).toEqual(markingIds);
		if (autosaved) {
			expect(loaded.autosaved).toBe(true);
			expect(loaded.contextRid).toBe(context);
		} else {
			const resource = resources.find((entry) => entry.rid === rid);
			expect(resource?.parent).toBe(parent);
			expect(resource?.markings).toEqual(markingIds);
		}
		const snapshot = await kvGet<{ analyses: unknown[] }>("contour", "state");
		expect(snapshot?.analyses).toContainEqual(loaded);
		expect((await call(`${path}?${query}`, "POST")).status).toBe(409);
		expect(await data(`/analyses/${rid}`)).toEqual(loaded);
	});
}

for (const path of [
	"/analyses/create-analysis-with-ref",
	"/analyses/create-analysis-with-ref/v2",
	"/analyses/create-analysis-with-ref/v3",
]) {
	test(`${path} creates and persists a real dataset path`, async () => {
		const rid = `ri.contour.main.analysis.${crypto.randomUUID()}`;
		const created = await data(`${path}?analysisRid=${rid}&name=Orders&markings=review`, "POST", {
			id: "ri.foundry.main.dataset.orders",
			branch: "master",
			refName: "Order source",
		});
		expect(created.id).toEqual({ rid });
		expect(created.name).toBe("Orders");
		expect(created.markings).toEqual(["review"]);
		expect(created.refs).toHaveLength(1);
		const ref = await data(`/refs/${created.refs[0].rid}`);
		expect(ref.name).toBe("Order source");
		expect(getRef(ref.id.rid)?.nodes[0].boardState.startingSetDescription).toMatchObject({
			type: "initial", identifier: "ri.foundry.main.dataset.orders:master",
		});
		expect(await data(`/analyses/${rid}`)).toEqual(created);
		const snapshot = await kvGet<{ analyses: unknown[]; refs: Array<{ id: { rid: string } }> }>("contour", "state");
		expect(snapshot?.analyses).toContainEqual(created);
		expect(snapshot?.refs.some((savedRef) => savedRef.id.rid === ref.id.rid)).toBe(true);
		const linked = await data(path, "POST", { refId: ref.id });
		expect(linked.refs).toEqual([ref.id]);
		expect(linked.id).not.toEqual(created.id);
	});
}

test("invalid reference creation and batch attachment leave no partial analysis state", async () => {
	const rid = `ri.contour.main.analysis.${crypto.randomUUID()}`;
	expect((await call(`/analyses/create-analysis-with-ref/v3?analysisRid=${rid}`, "POST", { refId: { rid: "missing" } })).status).toBe(404);
	expect((await call(`/analyses/${rid}`)).status).toBe(404);
	const target = await create();
	const ref = await data("/refs", "POST", { id: "ri.foundry.main.dataset.orders" });
	expect((await call(`/analyses/${target}/metadata/batch-refs`, "POST", [{ refId: ref.id }, { refId: { rid: "missing" } }])).status).toBe(404);
	for (const invalid of [[{ refId: ref.id }, null], { refs: "invalid" }, {}]) {
		expect((await call(`/analyses/${target}/metadata/batch-refs`, "POST", invalid)).status).toBe(400);
	}
	expect((await data(`/analyses/${target}`)).refs).toEqual([]);
});

test("router distinguishes analysis routes from unknown paths and reports missing analyses", async () => {
	const dispatchPath = async (method: string, path: string, value?: unknown) => {
		const url = new URL(`http://localhost/contour/api${path}`);
		return dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	};
	const rid = await create();
	const response = await dispatchPath("PUT", `/analyses/${rid}/metadata/name`, "Routed");
	expect(response?.status).toBe(200);
	expect((await data(`/analyses/${rid}`)).name).toBe("Routed");
	const missing = await dispatchPath("PUT", "/analyses/absent/metadata/name", "No");
	expect(missing?.status).toBe(404);
	expect(await missing?.json()).toMatchObject({ errorName: "Contour:DatasetViewNotFound" });
	expect(await dispatchPath("PUT", "/analyses/absent/unknown/leaf")).toBeUndefined();
	expect(await dispatchPath("PUT", `/analyses/${rid}/metadata/unknown`)).toBeUndefined();
});

test("required parameters follow node ancestry, exclude unused and disabled parameters and deduplicate requests", async () => {
	const rid = await create();
	const parameter = (await data(`/analyses/${rid}/metadata/parameters/add`, "POST", { name: "country", type: "STRING" })).parameters[0];
	await data(`/analyses/${rid}/metadata/parameters/add`, "POST", { name: "unused", type: "STRING" });
	const other = (await data(`/analyses/${rid}/metadata/parameters/add`, "POST", { name: "limit", type: "INTEGER" })).parameters[2];
	const view = await data("/refs", "POST", { id: "ri.foundry.main.dataset.orders" });
	await data(`/analyses/${rid}/metadata/refs`, "POST", { refId: view.id });
	const ref = getRef(view.id.rid);
	if (!ref) throw new Error("missing parameter ref");
	const first = insertNode(ref, view.head.id, "filter", { term: { parameterId: parameter.id } }, {});
	const second = insertNode(ref, first.id, "expression", { expression: "$limit + 1" }, {});
	const disabled = insertNode(ref, second.id, "expression", { expression: "$unused", isDisabled: true }, {});
	const request = (nodeId: string) => ({ analysisRid: rid, refId: ref.id, nodeId, includeBoardLocalParams: false });
	expect(await data("/analyses/required-parameters", "POST", [request(view.head.id)])).toEqual([]);
	expect(await data("/analyses/required-parameters", "POST", [request(first.id), request(disabled.id), request(first.id)])).toEqual([parameter, other]);
	expect(await data("/analyses/required-parameters-by-node", "POST", [request(first.id), request(second.id), request(disabled.id)])).toEqual({
		[first.id]: [parameter],
		[second.id]: [parameter, other],
		[disabled.id]: [parameter, other],
	});
	await data(`/analyses/${rid}/metadata/parameters/${parameter.id.id}`, "DELETE");
	expect(await data("/analyses/required-parameters", "POST", [request(disabled.id)])).toEqual([other]);
});
