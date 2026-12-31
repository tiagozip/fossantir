import { expect, test } from "bun:test";
import build2 from "../services/build2";

const fetchApi = async (path: string, options?: RequestInit) => {
	const url = new URL(`http://localhost${path}`);
	const method = options?.method ?? (options?.body ? "POST" : "GET");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: options?.body,
	});
	const response = await build2.handle({
		path: url.pathname,
		url,
		req,
		method,
		body: async () => options?.body ? JSON.parse(options.body as string) : undefined,
		form: async () => new FormData(),
	});
	if (response instanceof Response) return response;
	throw new Error("Handler did not return a response");
};

test("build2 cancel endpoints mark run as CANCELED", async () => {
	const trigger = await fetchApi("/build2/api/manager/submitBuild", {
		method: "POST",
		body: JSON.stringify({ datasetRid: "ri.foundry.main.dataset.fake", branch: "master" }),
	});
	const triggerBody = (await trigger.json()) as { buildRid: string };
	const buildRid = triggerBody.buildRid;
	expect(buildRid).toContain("ri.foundry.main.build");

	const cancelRes = await fetchApi(`/build2/api/manager/builds/${encodeURIComponent(buildRid)}`, {
		method: "DELETE",
	});
	expect(cancelRes.status).toBe(204);

	const statusRes = await fetchApi(`/build2/api/info/builds/${encodeURIComponent(buildRid)}`);
	const statusBody = (await statusRes.json()) as { buildStatus: string };
	expect(statusBody.buildStatus).toBe("CANCELED");
});

test("build2 fails dataset build with no pipeline", async () => {
	const trigger = await fetchApi("/build2/api/manager/submitBuild", {
		method: "POST",
		body: JSON.stringify({ datasetRid: "ri.foundry.main.dataset.no-pipeline", branch: "master" }),
	});
	const triggerBody = (await trigger.json()) as { buildRid: string };
	
	const statusRes = await fetchApi(`/build2/api/info/builds/${encodeURIComponent(triggerBody.buildRid)}`);
	const statusBody = (await statusRes.json()) as { buildStatus: string; status: string };
	expect(statusBody.buildStatus).toBe("FAILED");
});
