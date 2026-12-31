import { expect, test } from "bun:test";
import { operationDispatch } from "./operation-dispatch";

const call = (method: string, path: string, input?: unknown) => operationDispatch(method, `/issues/api${path}`, input);

test("search-v2 filters shared issues, sorts pages and computes scoped aggregations", async () => {
	const target = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const create = async (title: string, severity: string, linkedResourceRid = target) => {
		const response = await call("POST", "/issues", { title, severity, linkedResourceRid });
		expect(response.status).toBe(200);
		return response.data.rid as string;
	};
	const first = await create("triage alpha", "HIGH_PRIORITY");
	const second = await create("triage beta", "LOW_PRIORITY");
	const unrelated = await create("triage unrelated", "BLOCKING", `other-${crypto.randomUUID()}`);
	try {
		const filters = [{ type: "targetRid", targetRid: { targetRids: [target] } }, { type: "text", text: { queries: ["triage"] } }];
		const request = { filters, sort: { field: "SEVERITY", direction: "DESC" }, count: 1, from: 0,
			aggregations: { open: { filters: [{ type: "status", status: { type: "include", include: ["OPEN"] } }] } } };
		const result = await call("POST", "/search/issues/v2/search-v2", request);
		expect(result.status).toBe(200);
		expect(result.data.issues).toEqual([first]);
		expect(result.data.hits[0].value.title).toBe("triage alpha");
		expect(result.data.totalHits).toBe(2);
		expect(result.data.aggregations.open.value).toBe(2);
		const next = await call("POST", "/search/issues/v2/search-v2", { ...request, from: 1 });
		expect(next.data.issues).toEqual([second]);
		expect((await call("PUT", `/issues/${first}`, { status: "CLOSED" })).status).toBe(200);
		const changed = await call("POST", "/search/issues/v2/search-v2", { ...request, count: 10 });
		expect(changed.data.aggregations.open.value).toBe(1);
		const open = await call("POST", "/search/issues/v2/search-v2", { ...request, filters: [...filters, ...request.aggregations.open.filters] });
		expect(open.data.issues).toEqual([second]);
		expect(open.data.totalHits).toBe(1);
	} finally {
		await call("DELETE", "/batch/issues", [first, second, unrelated]);
	}
});
