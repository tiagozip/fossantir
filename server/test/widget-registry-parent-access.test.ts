import { afterAll, beforeAll, expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const base = "/widget-registry/api/widget-sets";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const outsider: CurrentUser = { id: crypto.randomUUID(), username: "widget-outsider", displayName: "Outsider", email: "", isAdmin: false };

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	return { status: response?.status ?? 0, body: await response?.json().catch(() => null) };
};

test("widget lookups do not reveal a widget set the caller cannot read", async () => {
	const { body: set } = await call(fallbackUser, "POST", "", { name: "restricted" });
	const id = `chart-${crypto.randomUUID()}`;
	const { body: widget } = await call(fallbackUser, "POST", `/${set.rid}/widgets`, { id });
	await call(fallbackUser, "POST", `/${set.rid}/releases`, { version: "1.0.0" });
	const lookups = async (user: CurrentUser) => ({
		parents: (await call(user, "PUT", "/parent/bulk", { widgetRids: [widget.rid] })).body.widgetSets,
		widgets: (await call(user, "PUT", "/widgets/bulk", { widgetRids: [widget.rid] })).body.widgets,
		byId: (await call(user, "PUT", "/widgets/id/bulk", { widgetIds: [id] })).body.widgets,
		releases: (await call(user, "PUT", "/widgets/releases/bulk", { widgetRids: [widget.rid] })).body.releases,
	});

	const parent = await call(fallbackUser, "GET", `/parent/${widget.rid}`);
	expect(parent.status).toBe(200);
	expect(parent.body.rid).toBe(set.rid);
	const owned = await lookups(fallbackUser);
	expect(owned.parents[widget.rid].rid).toBe(set.rid);
	expect(owned.widgets).toHaveLength(1);
	expect(owned.byId).toHaveLength(1);
	expect(owned.releases).toHaveLength(1);

	const lookedUp = await lookups(outsider);
	expect(lookedUp).toEqual({ parents: {}, widgets: [], byId: [], releases: [] });
	const denied = await call(outsider, "GET", `/parent/${widget.rid}`);
	expect(denied.status).toBe(403);
	expect(denied.body.errorCode).toBe("PERMISSION_DENIED");
});
