import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import mlLive from "../services/foundry-ml-live";

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const res = await mlLive.handle({
		path,
		url,
		method,
		req: new Request(url, {
			method,
			body: payload ? JSON.stringify(payload) : undefined,
		}),
		body: async () => payload,
	} satisfies Ctx);
	expect(res).toBeDefined();
	return res as Response;
};

test("foundry-ml-live lists and transforms live deployments", async () => {
	const created = await call("/foundry-ml-live/api/liveDeployments", "POST", {
		modelRid: "ri.models.main.model.live-demo",
		modelVersionRid: "ri.models.main.model-version.live-demo",
		name: "Live deployment",
	});
	expect(created.status).toBe(200);
	const deployment = await created.json();
	expect(deployment.liveDeploymentRid).toStartWith(
		"ri.foundry-ml-live.main.deployment.",
	);

	const listed = await call("/foundry-ml-live/api/liveDeployments");
	expect(listed.status).toBe(200);
	const page = await listed.json();
	const listedDeployment = page.values.find(
		(item: { liveDeploymentRid: string }) =>
			item.liveDeploymentRid === deployment.liveDeploymentRid,
	);
	expect(listedDeployment.modelRid).toBe("ri.models.main.model.live-demo");

	const transformed = await call(
		`/foundry-ml-live/api/liveDeployments/${encodeURIComponent(deployment.liveDeploymentRid)}/transformJson`,
		"POST",
		{ input: { rows: [{ score: 0.25 }] } },
	);
	expect(transformed.status).toBe(200);
	expect(await transformed.json()).toEqual({
		output: { rows: [{ score: 0.25 }] },
		liveDeploymentRid: deployment.liveDeploymentRid,
		status: "SUCCEEDED",
	});
});

test("foundry-ml-live returns 404 for unknown deployments", async () => {
	const missing = await call(
		"/foundry-ml-live/api/liveDeployments/ri.foundry-ml-live.main.deployment.missing/transformJson",
		"POST",
		{ input: { rows: [] } },
	);
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe(
		"Default:NotFound",
	);
});
