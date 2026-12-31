import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { me, resources, type Resource } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, input: unknown) => {
	const url = new URL(`/multipass/api${path}`, "http://localhost");
	const request = new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("constraints verify active markings and inherited resource markings", async () => {
	const previous = await kvGet<{ categories: unknown[]; markings: unknown[] }>("multipass-markings", "state");
	const suffix = crypto.randomUUID();
	const allowed = `allowed-${suffix}`;
	const blocked = `blocked-${suffix}`;
	const category = `category-${suffix}`;
	const at = new Date().toISOString();
	const parent: Resource = { rid: `ri.compass.main.folder.${suffix}`, type: "compass-folder", name: "parent", parent: null, createdAt: at, updatedAt: at, createdBy: me.id, markings: [allowed] };
	const child: Resource = { ...parent, rid: `ri.compass.main.folder.child-${suffix}`, parent: parent.rid, markings: [] };
	const stored = [allowed, blocked].map((id) => ({ id, categoryId: category, access: [me.id], isDeleted: false }));
	await kvSet("multipass-markings", "state", { categories: [...(previous?.categories ?? []), { id: category }], markings: [...(previous?.markings ?? []), ...stored] });
	resources.push(parent, child);
	try {
		const constraint = { constraints: [{ categoryId: category, type: "REQUIRED", markingIds: [allowed] }], defaultDeniedMarkingTypes: ["MANDATORY"] };
		const good = { constraint, markingIds: [allowed] };
		const bad = { constraint, markingIds: [blocked] };
		expect(await (await call("/authz/constraint/verify", good)).json()).toBe(true);
		expect(await (await call("/authz/constraint/verify", bad)).json()).toBe(false);
		expect(await (await call("/authz/constraint/verify-for-markings", bad)).json()).toBe(false);
		expect(await (await call("/authz/constraint/verify-for-markings", good)).json()).toBe(true);
		expect(await (await call("/authz/constraint/verify-for-markings/v2", [good, bad, { constraint, markingIds: [] }, {constraint, markingIds: [allowed, allowed]}, {constraint, markingIds: ["unknown"]}])).json()).toEqual([true, false, false, true, false]);
		expect(await (await call("/authz/constraint/verify-from-resource", { constraint, resourceRid: child.rid })).json()).toBe(true);
		parent.markings = [blocked];
		expect(await (await call("/authz/constraint/verify-from-resource", { constraint, resourceRid: child.rid })).json()).toBe(false);
		const allowedOnly = { constraints: [{ categoryId: category, type: "ALLOWED", markingIds: [allowed] }], defaultDeniedMarkingTypes: ["MANDATORY"] };
		expect(await (await call("/authz/constraint/verify-for-markings/v2", [
			{ constraint: allowedOnly, markingIds: [] },
			{ constraint: allowedOnly, markingIds: [allowed, blocked] },
			{ constraint: { ...allowedOnly, constraints: [] }, markingIds: [allowed] },
		])).json()).toEqual([true, false, false]);
		const resourceCheck = await call("/authz/constraint/verify", { constraint, resourceRid: child.rid });
		expect(resourceCheck.status).toBe(200);
		expect(await resourceCheck.json()).toBe(false);
		const retired = stored.map((marking) => ({ ...marking, isDeleted: marking.id === allowed }));
		await kvSet("multipass-markings", "state", { categories: [...(previous?.categories ?? []), { id: category }], markings: [...(previous?.markings ?? []), ...retired] });
		expect(await (await call("/authz/constraint/verify-for-markings/v2", [good])).json()).toEqual([false]);
		expect((await call("/authz/constraint/verify-for-markings/v2", good)).status).toBe(400);
	} finally {
		resources.splice(resources.indexOf(child), 1);
		resources.splice(resources.indexOf(parent), 1);
		await kvSet("multipass-markings", "state", previous ?? { categories: [], markings: [] });
	}
});
