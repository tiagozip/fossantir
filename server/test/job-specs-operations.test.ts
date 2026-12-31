import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (suffix: string, payload?: unknown, method = "POST", headers?: HeadersInit) => {
	const url = new URL(suffix.startsWith("/") ? suffix : `/build2/api/jobspecs/${suffix}`, "http://localhost");
	const request = new Request(url, {
		method,
		headers: { "content-type": "application/json", ...headers },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(request, url, url.pathname);
	expect(response?.status).toBeLessThan(300);
	return response?.status === 204 ? undefined : response?.json();
};

test("job specs persist through both write variants, history, graph, permissions and removals", async () => {
	const source = "ri.foundry.main.dataset.flights";
	const output = "ri.foundry.main.dataset.orders";
	const rid = `ri.foundry.main.job-spec.${crypto.randomUUID()}`;
	const spec = {
		rid,
		workerType: "SQL",
		branch: "master",
		inputSpecs: [{ datasetLocator: { datasetRid: source } }],
		outputSpecs: [{ datasetLocator: { datasetRid: output } }],
		computationParameters: { query: "select * from flights" },
	};
	try {
		await call("/build2/api/jobspecs/put-jobspecs", { putJobSpecRequests: [spec] });
		expect((await call(`/build2/api/jobspecs/${rid}`, undefined, "GET")).workerType).toBe("SQL");
		expect((await call("/build2/api/jobspecs/get-jobspecs", { jobSpecRids: [rid] }))[rid].computationParameters.query).toBe(spec.computationParameters.query);
		expect((await call("/build2/api/jobspecs/get-historical-jobspecs", { jobSpecRids: [rid] }))[rid].rid).toBe(rid);
		expect((await call("/build2/api/jobspecs/get-jobspecs-for-datasets-and-branches", [{ datasetRid: output, branch: "master" }]))[0].jobSpec.rid).toBe(rid);
		const permissionPaths = [
			"/build2/api/jobspecs/can-edit-jobspecs-with-workers",
			"/build2/api/jobspecs/can-put-jobspecs",
			"/build2/api/jobspecs/can-remove-jobspecs",
		];
		for (const path of permissionPaths)
			expect((await call(path, { jobSpecRids: [rid] }))[rid]).toBe(true);
		const graphPaths = [
			"/build2/api/jobspecs/branches/master/connecting-jobspecs",
			"/build2/api/jobspecs/branches/master/connecting-jobspec-nodes",
			"/build2/api/jobspecs/branches/master/downstream-jobspecs-nodes",
			"/build2/api/jobspecs/branches/master/upstream-jobspec-nodes",
		];
		for (const path of graphPaths) {
			const graph = await call(path, { datasetRids: path.endsWith("upstream-jobspec-nodes") ? [output] : [source, output] });
			expect(graph.some((entry: { rid?: string; jobSpec?: { rid: string } }) => (entry.rid ?? entry.jobSpec?.rid) === rid)).toBe(true);
		}
		const updated = { ...spec, computationParameters: { query: "select 1" } };
		expect(await call("/build2/api/jobspecs/put-jobspecs2", { putJobSpecRequests: [updated] })).toEqual([rid]);
		expect((await call(`/build2/api/jobspecs/${rid}`, undefined, "GET")).computationParameters.query).toBe("select 1");
		const historical = { ...spec, computationParameters: { query: "select 0" } };
		const historian = crypto.randomUUID();
		await call("/build2/api/jobspecs/put-historical-jobspec", { putJobSpecRequests: [historical] }, "POST", { "On-Behalf-Of": historian });
		expect(await call(`/build2/api/jobspecs/get-historical-jobspec/${rid}`, undefined, "GET")).toEqual(historical);
		const history = await kvGet<{ entries: Array<[string, { updatedBy: string }]> }>("build2", "job-spec-history");
		expect(history?.entries.find(([id]) => id === rid)?.[1].updatedBy).toBe(historian);
		expect((await call("/build2/api/jobspecs/get-historical-jobspecs", { jobSpecRids: [rid] }))[rid].computationParameters.query).toBe("select 0");
		expect((await call(`/build2/api/jobspecs/${rid}`, undefined, "GET")).computationParameters.query).toBe("select 1");
		const delegated = { ...updated, computationParameters: { query: "select 2" } };
		const delegate = crypto.randomUUID();
		await call("/build2/api/jobspecs/put-jobspecs-on-behalf-of", { putJobSpecRequests: [delegated] }, "POST", { "On-Behalf-Of": delegate });
		expect((await call(`/build2/api/jobspecs/${rid}`, undefined, "GET")).computationParameters.query).toBe("select 2");
		const saved = await kvGet<{ entries: Array<[string, { updatedBy: string }]> }>("build2", "job-specs");
		expect(saved?.entries.find(([id]) => id === rid)?.[1].updatedBy).toBe(delegate);
		const survivor = { ...spec, rid: `ri.foundry.main.job-spec.${crypto.randomUUID()}`, computationParameters: { query: "select 3" } };
		await call("/build2/api/jobspecs/put-jobspecs2", { putJobSpecRequests: [survivor] });
		await call("/build2/api/jobspecs/remove-jobspecs2", { jobSpecRids: [rid] });
		const remaining = await call("/build2/api/jobspecs/get-jobspecs", { jobSpecRids: [rid, survivor.rid] });
		expect(remaining[rid]).toBeUndefined();
		expect(remaining[survivor.rid].computationParameters.query).toBe("select 3");
		await call("/build2/api/jobspecs/remove-jobspecs2", { jobSpecRids: [survivor.rid] });
		expect(await call(`/build2/api/jobspecs/get-historical-jobspec/${rid}`, undefined, "GET")).toEqual(delegated);
		await call("/build2/api/jobspecs/put-jobspecs", { putJobSpecRequests: [spec] });
		await call("/build2/api/jobspecs/remove-jobspecs", { jobSpecRids: [rid] });
		expect((await call("/build2/api/jobspecs/get-jobspecs", { jobSpecRids: [rid] }))[rid]).toBeUndefined();
	} finally {
		await call("/build2/api/jobspecs/remove-jobspecs", { jobSpecRids: [rid] });
	}
});
