import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import contour from "../services/contour";

registerExtraSeed();
const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, { method });
	const response = await contour.handle({ req, url, path: url.pathname, method, body: async () => value });
	expect(response?.status).toBe(200);
	return response!.json();
};

test("poll completed jobs and distinguish an unknown job", async () => {
	const missing = await call("/long-poll/job/missing/status");
	expect(missing).toEqual({ type: "notFound", notFound: { jobId: "missing" } });
	const ref = await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders" });
	const submitted = await call(`/results/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/submit-on-board`, "POST", {});
	const jobId = submitted.main.jobSucceeded.jobId;
	expect(await call(`/long-poll/job/${jobId}/status`)).toEqual({ type: "succeeded", succeeded: { jobId } });
});
