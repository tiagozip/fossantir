import { kvGet, kvSet } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { checkTestable } from "./eddie";

const prefix = "/ai-fde/api/unit-test-run";
type Job = { state: "COMPLETED" | "CANCELED"; result: unknown; request: unknown; ownerId: string };

const svc: Service = {
	name: "unit-test-runner",
	prefix,
	async handle({ path, method, body }) {
		if (method !== "POST") return undefined;
		const action = path.slice(prefix.length);
		if (!["/request", "/result", "/cancel"].includes(action)) return undefined;
		const input = await body();
		const ownerId = currentUser().id;
		if (action === "/request") {
			const payload = input?.type === "pipelineUnitTest" ? input.pipelineUnitTest : undefined;
			if (!payload || !Array.isArray(payload.tests) || !payload.pipeline || !Array.isArray(payload.pipeline.transforms)) return invalidArgument();
			const checked = checkTestable(payload);
			const result = { type: "success", success: { pipelineUnitTest: checked } };
			const jobId = crypto.randomUUID();
			await kvSet("unit-test-runner", jobId, { state: "COMPLETED", result, request: payload, ownerId } satisfies Job);
			return json({ result: { type: "success", success: { jobId, result } } });
		}
		if (typeof input?.jobId !== "string" || !input.jobId) return invalidArgument();
		const job = await kvGet<Job>("unit-test-runner", input.jobId);
		if (!job || job.ownerId !== ownerId) return resourceNotFound();
		if (action === "/result") return json({ result: job.state === "CANCELED" ? { type: "error", error: { message: "Canceled" } } : job.result });
		await kvSet("unit-test-runner", input.jobId, { ...job, state: "CANCELED" });
		return json({});
	},
};
export default svc;
