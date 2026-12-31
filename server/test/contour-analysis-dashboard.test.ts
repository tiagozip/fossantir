import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";

registerExtraSeed();
beforeAll(async () => {
	await loadServices();
});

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

const create = async () => (await data("/analyses/create-analysis/v3?name=Dashboard", "POST")).rid as string;

test("dashboard sessions expose attached nodes and persist versioned edits without losing state on conflicts", async () => {
	const rid = await create();
	const ref = await data("/refs", "POST", { id: "ri.foundry.main.dataset.orders" });
	await data(`/analyses/${rid}/metadata/refs`, "POST", { refId: ref.id.rid });
	const initial = await data(`/dashboard/${rid}/session/editor`);
	expect(initial.dashboard.version).toBe(0);
	expect(initial.currentNodes).toHaveLength(1);
	expect(initial.currentNodes[0]).toMatchObject({ refRid: ref.id.rid, nodeId: ref.head.id });
	const dashboard = { ...initial.dashboard, version: 1, title: { type: "v0", v0: { value: "Order dashboard" } }, boardCells: { orders: { refRid: ref.id.rid, nodeId: ref.head.id } } };
	expect(await data(`/dashboard/${rid}/session/editor`, "POST", dashboard)).toEqual({ type: "updated", updated: {} });
	expect((await data(`/dashboard/${rid}/session/viewer`)).dashboard).toEqual(dashboard);
	const nextNode = await data(`/refs/${ref.id.rid}/nodes`, "POST", {
		boardType: "markdown",
		boardState: { "@type": "MarkdownBoardStateV1", markdown: "Updated source" },
	});
	const refreshed = await data(`/dashboard/${rid}/session/viewer?skipUpdate=true`);
	expect(refreshed.dashboard).toEqual(dashboard);
	expect(refreshed.currentNodes).toHaveLength(1);
	expect(refreshed.currentNodes[0]).toMatchObject({
		refRid: ref.id.rid,
		nodeId: nextNode.metadata.id.id,
	});
	expect(refreshed.currentNodes[0].nodeId).not.toBe(ref.head.id);
	const stored = await kvGet<{ dashboards: Array<[string, unknown]> }>("contour", "state");
	expect(stored?.dashboards.find(([id]) => id === rid)?.[1]).toEqual(dashboard);
	expect((await data(`/dashboard/${rid}/session/editor`, "POST", dashboard)).type).toBe("versionMismatch");
	await data(`/lock/${rid}/session/editor/acquire-analysis-lock`, "POST");
	expect((await data(`/dashboard/${rid}/session/other`, "POST", { ...dashboard, version: 2 })).type).toBe("locked");
	expect((await data(`/dashboard/${rid}/session/viewer`)).dashboard).toEqual(dashboard);
});

test("dashboard overrides are isolated by analysis and ID in postgres", async () => {
	const rid = await create();
	const other = await create();
	const overrides = { boardStateOverrides: { orders: { isDisabled: true } }, parameterMap: { parameters: { region: "EU" } } };
	const id = await data(`/dashboard/${rid}/overrides`, "POST", overrides);
	const second = await data(`/dashboard/${rid}/overrides`, "POST", { ...overrides, parameterMap: { parameters: { region: "US" } } });
	expect(id).not.toBe(second);
	expect(await data(`/dashboard/${rid}/overrides/${id}`)).toEqual(overrides);
	expect((await data(`/dashboard/${rid}/overrides/${second}`)).parameterMap.parameters.region).toBe("US");
	expect(await kvGet("contour-dashboard-overrides", `${rid}:${id}`)).toEqual(overrides);
	expect((await call(`/dashboard/${other}/overrides/${id}`)).status).toBe(404);
	expect((await call(`/dashboard/${rid}/overrides`, "POST", [])).status).toBe(400);
	expect((await call(`/dashboard/${rid}/overrides/absent`)).status).toBe(404);
	expect(await data(`/dashboard/${rid}/overrides/${id}`)).toEqual(overrides);
});

test("export permissions resolve an existing analysis and its source datasets", async () => {
	const rid = await create();
	const ref = await data("/refs", "POST", { id: "ri.foundry.main.dataset.orders" });
	await data(`/analyses/${rid}/metadata/refs`, "POST", { refId: ref.id.rid });
	expect(await data(`/dashboard/${rid}`, "POST", { type: "pdfV1" })).toEqual({ canExport: true });
	const source = resources.find((resource) => resource.rid === "ri.foundry.main.dataset.orders");
	if (!source) throw new Error("missing source dataset");
	const organization = source.organization;
	try {
		source.organization = "ri.multipass.main.organization.foreign";
		const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => data(`/dashboard/${rid}`, "POST", { type: "pdfV1" }));
		expect(denied).toEqual({ canExport: false });
	} finally {
		source.organization = organization;
	}
	expect(await data(`/dashboard/${rid}`, "POST", { type: "pdfV1" })).toEqual({ canExport: true });
	expect((await call("/dashboard/absent", "POST", {})).status).toBe(404);
});
