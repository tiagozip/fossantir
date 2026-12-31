import { beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (base: string, method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("planning object sets normalize intersections without losing union semantics", async () => {
	const request = {
		objectSet: {
			type: "intersected",
			intersected: {
				objectSets: [
					{ type: "filter", filter: { objectType: "Order" } },
					{ type: "intersected", intersected: { objectSets: [
						{ type: "filter", filter: { objectType: "Customer" } },
						{ type: "filter", filter: { objectType: "Product" } },
					] } },
				],
			},
		},
		objectSetContext: { owningRid: "ri.report.test" },
	};
	const response = await call("/object-set-service/api", "POST", "/plan/logical", request);
	expect(response.status).toBe(200);
	const planned = await response.json();
	expect(planned.objectSets).toHaveLength(1);
	expect(planned.objectSets[0].id).toMatch(/^object-set-[a-f0-9]{16}$/);
	expect(planned.objectSets[0].objectSet.intersected.objectSets.map((set: { filter: { objectType: string } }) => set.filter.objectType)).toEqual(["Order", "Customer", "Product"]);
	expect(planned.objectSetContext.owningRid).toBe("ri.report.test");
	const repeat = await (await call("/object-set-service/api", "POST", "/plan/logical", request)).json();
	expect(repeat).toEqual(planned);
	const union = { type: "unioned", unioned: { objectSets: [request.objectSet, { type: "filter", filter: { objectType: "Invoice" } }] } };
	const altered = await (await call("/object-set-service/api", "POST", "/plan/logical", { ...request, objectSet: union })).json();
	expect(altered.objectSets[0].objectSet).toEqual({ ...union, unioned: { objectSets: [planned.objectSets[0].objectSet, union.unioned.objectSets[1]] } });
	const digest = createHash("sha256").update("logical-plan-v3:").update(JSON.stringify(request)).digest("hex");
	expect(await kvGet("object-set-plans", digest)).toEqual(planned);

	const group = { type: "intersected", intersected: { objectSets: [request.objectSet], label: "scope" } };
	const scoped = { type: "intersected", intersected: { objectSets: [group, union.unioned.objectSets[1]] } };
	const scopedResponse = await call("/object-set-service/api", "POST", "/plan/logical", { ...request, objectSet: scoped });
	expect(scopedResponse.status).toBe(200);
	expect((await scopedResponse.json()).objectSets[0].objectSet).toEqual({
		...scoped,
		intersected: { objectSets: [{ ...group, intersected: { ...group.intersected, objectSets: planned.objectSets[0].objectSet.intersected.objectSets } }, union.unioned.objectSets[1]] },
	});
});

test("platform SDK routes derive compatible versions from the installed project", async () => {
	const latest = await call("/ai-fde/api", "GET", "/platform-sdks/foundry-sdk/latest");
	expect(await latest.json()).toMatch(/^2\.88\./);
	const compatible = await call(
		"/ai-fde/api",
		"GET",
		"/platform-sdks/foundry-sdk/latest/2?minimumMinorVersion=80",
	);
	expect(await compatible.json()).toMatch(/^2\.88\./);
});

test("plugin store operations read and mutate postgres-backed plugin state", async () => {
	const id = crypto.randomUUID();
	const agentId = crypto.randomUUID();
	await kvSet("magritte-plugins", "plugins", {
		[id]: { id, name: "Ops plugin", agentIds: [agentId] },
	});
	const base = "/magritte-coordinator/api";
	expect(Object.keys(await (await call(base, "GET", "/plugin-store/plugins")).json())).toContain(id);
	expect(await (await call(base, "GET", "/plugin-store/plugins/rids")).json()).toContain(id);
	expect(Object.keys(await (await call(base, "GET", `/plugin-store/plugins/agent/${agentId}`)).json())).toContain(id);
	expect(await (await call(base, "GET", `/plugin-store/plugin/${id}/agents`)).json()).toEqual([agentId]);
	expect(Object.keys(await (await call(base, "POST", "/plugin-store/plugin/metadata", [id])).json())).toEqual([id]);
	const migration = await (await call(base, "PUT", `/plugin-store/plugin/${id}/migrate`, { parentRid: null })).json();
	expect(migration.resourceRid).toStartWith("ri.compass.main.connection.");
	expect((await (await call(base, "GET", "/plugin-store/plugin/migration/status")).json())[id].type).toBe("migrated");
	await call(base, "DELETE", `/plugin-store/plugin/${id}/agent/${agentId}`);
	expect(await (await call(base, "GET", `/plugin-store/plugin/${id}/agents`)).json()).toEqual([]);
	await call(base, "DELETE", `/plugin-store/plugin/${id}`);
	expect(await (await call(base, "GET", "/plugin-store/plugins/rids")).json()).not.toContain(id);
});
