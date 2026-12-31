import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import contour from "../services/contour";

registerExtraSeed();

const call = async (path: string, method: string, input?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const result = await contour.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
	expect(result?.status).toBe(200);
	return result as Response;
};
const stream = async (owner: string, jobId: string) => (await (await call(`/streaming-results/owning-rid/${owner}/jobs/${jobId}/stream`, "GET")).json());

test("assigned column stats operations enumerate dataset values and analysis parameter values", async () => {
	const rid = "ri.foundry.main.dataset.orders";
	const analysisId = `ri.contour.main.analysis.${crypto.randomUUID()}`;
	await call(`/analyses?analysisRid=${analysisId}`, "POST", {});
	const updated = await (await call(`/analyses/${analysisId}/metadata/parameters/add`, "POST", {
		enumerationInfo: { dataset: { rid, branch: "master", column: "status" } },
	})).json();
	const parameterId = updated.parameters[0].id.id;
	const suggestedPath = `/column-stats/${analysisId}/get-column-suggested-values`;
	const parameterPath = `/column-stats/analyses/${analysisId}/parameters/${parameterId}/enumerate`;
	const suggested = await (await call(suggestedPath, "POST", {
		resource: rid, branch: "master", columns: ["status"],
	})).json();
	const values = await stream(analysisId, suggested.jobInfo.succeeded.jobId);
	expect(values.results[0]).toContain("delivered");
	const filtered = await (await call(suggestedPath, "POST", {
		resource: rid, branch: "master", columns: ["status"], columnsToFilter: { status: ["shipped"] },
	})).json();
	const filteredValues = await stream(analysisId, filtered.jobInfo.succeeded.jobId);
	expect(filteredValues.results[0]).toEqual(["shipped"]);
	const enumerated = await (await call(parameterPath, "GET")).json();
	const parameterValues = await stream(rid, enumerated.jobSucceeded.jobId);
	expect(parameterValues.results[0]).toContain("delivered");
	expect(parameterValues.results[0]).not.toContain("unknown-status");
});
