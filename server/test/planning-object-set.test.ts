import { beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (input: unknown) => {
	const url = new URL("http://localhost/object-set-service/api/plan/logical");
	const response = await dispatch(new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	}), url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("logical planning collapses singleton combinations and isolates cached contexts", async () => {
	const leaf = { type: "filter", filter: { objectType: "Order" } };
	const request = {
		objectSet: { type: "unioned", unioned: { objectSets: [
			{ type: "intersected", intersected: { objectSets: [leaf] } },
		] } },
		objectSetContext: { ontologyBranchRid: `ri.branch..branch.${crypto.randomUUID()}` },
	};
	const response = await call(request);
	expect(response.status).toBe(200);
	const plan = await response.json();
	expect(plan.objectSets[0].objectSet).toEqual(leaf);
	expect(plan.objectSetContext).toEqual(request.objectSetContext);
	const digest = createHash("sha256").update("logical-plan-v3:").update(JSON.stringify(request)).digest("hex");
	expect(await kvGet("object-set-plans", digest)).toEqual(plan);
	expect(await (await call(request)).json()).toEqual(plan);
	const otherContext = { ontologyBranchRid: `ri.branch..branch.${crypto.randomUUID()}` };
	const other = await (await call({ ...request, objectSetContext: otherContext })).json();
	expect(other.objectSets[0].id).not.toBe(plan.objectSets[0].id);
	expect(other.objectSets[0].objectSet).toEqual(leaf);
	expect(other.objectSetContext).toEqual(otherContext);
	expect((await call({ objectSet: null })).status).toBe(400);
});
