import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { userContext, fallbackUser } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { resources } from "../lib/store";
import contour from "../services/contour";

registerExtraSeed();

const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const response = await contour.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	expect(response).toBeInstanceOf(Response);
	return response as Response;
};

const create = async () => {
	const analysis = await (await call("/analyses/create-analysis/v3?name=Dashboard", "POST")).json();
	const ref = await (await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" })).json();
	expect((await call(`/analyses/${analysis.rid}/metadata/refs`, "POST", { refId: ref.id.rid })).status).toBe(200);
	return { rid: analysis.rid as string, ref };
};

test("dashboard session updates persist, expose real heads, and enforce versions and locks", async () => {
	const { rid, ref } = await create();
	const path = `/dashboard/${rid}/session/editor`;
	const dashboard = {
		version: 1,
		boardCells: { orders: { id: "orders", refRid: ref.id.rid, changeId: ref.head.id } },
		title: { type: "v0", v0: { value: "Orders dashboard" } },
		textCells: { note: { type: "v0", v0: { blocks: [{ text: "Persisted note" }] } } },
	};
	const updated = await call(path, "POST", { dashboard });
	expect(updated.status).toBe(200);
	expect(await updated.json()).toEqual({ type: "updated", updated: {} });
	const read = await call(path);
	expect(read.status).toBe(200);
	const result = await read.json();
	expect(result.dashboard).toMatchObject(dashboard);
	expect(result.currentNodes).toEqual([{ refRid: ref.id.rid, nodeId: ref.head.id, changeId: expect.any(String) }]);
	const stored = await kvGet<{ dashboards: Array<[string, unknown]> }>("contour", "state");
	expect(stored?.dashboards.find(([id]) => id === rid)?.[1]).toMatchObject(dashboard);
	expect(await (await call(path, "POST", { dashboard })).json()).toEqual({ type: "versionMismatch", versionMismatch: {} });
	await call(`/lock/${rid}/session/editor/acquire-analysis-lock`, "POST");
	expect(await (await call(`/dashboard/${rid}/session/other`, "POST", { dashboard: { ...dashboard, version: 2 } })).json()).toEqual({ type: "locked", locked: {} });
	expect((await (await call(path)).json()).dashboard.version).toBe(1);
});

test("overrides round trip through postgres and remain scoped to their analysis", async () => {
	const { rid } = await create();
	const other = await create();
	const overrides = { boardStateOverrides: { orders: { limit: 3 } }, parameterMap: { parameters: { region: "west" } } };
	const stored = await call(`/dashboard/${rid}/overrides`, "POST", overrides);
	expect(stored.status).toBe(200);
	const id = await stored.json();
	expect(typeof id).toBe("string");
	expect(await kvGet("contour-dashboard-overrides", `${rid}:${id}`)).toEqual(overrides);
	const read = await call(`/dashboard/${rid}/overrides/${id}`);
	expect(read.status).toBe(200);
	expect(await read.json()).toEqual(overrides);
	const secondOverrides = { parameterMap: { parameters: { region: "east" } } };
	const second = await (await call(`/dashboard/${rid}/overrides`, "POST", secondOverrides)).json();
	expect(second).not.toBe(id);
	expect(await (await call(`/dashboard/${rid}/overrides/${second}`)).json()).toEqual(secondOverrides);
	expect(await (await call(`/dashboard/${rid}/overrides/${id}`)).json()).toEqual(overrides);
	expect((await call(`/dashboard/${rid}/overrides/missing`)).status).toBe(404);
	expect((await call(`/dashboard/${other.rid}/overrides/${id}`)).status).toBe(404);
	expect((await call(`/dashboard/${rid}/overrides`, "POST", [])).status).toBe(400);
});

test("dashboard export permissions depend on the caller's resource access", async () => {
	const { rid } = await create();
	const allowed = await call(`/dashboard/${rid}`, "POST", {});
	expect(allowed.status).toBe(200);
	expect(await allowed.json()).toEqual({ canExport: true });
	const source = resources.find((resource) => resource.rid === "ri.foundry.main.dataset.orders");
	if (!source) throw new Error("missing source dataset");
	const organization = source.organization;
	try {
		source.organization = `ri.multipass..organization.${crypto.randomUUID()}`;
		const denied = await userContext.run({ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] }, () => call(`/dashboard/${rid}`, "POST", {}));
		expect(denied.status).toBe(200);
		expect(await denied.json()).toEqual({ canExport: false });
	} finally {
		source.organization = organization;
	}
	expect((await call("/dashboard/ri.contour.main.analysis.missing", "POST", {})).status).toBe(404);
});
